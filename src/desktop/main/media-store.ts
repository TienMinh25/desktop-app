import { lstat, realpath } from "node:fs/promises"
import { extname, isAbsolute, join, posix, win32 } from "node:path"
import type { OpenMediaPathResult } from "../../contracts/session-history"
import type { Db } from "../../infrastructure/db/sqlite"
import { searchWorkspaceFiles } from "./workspace-files"

export const MEDIA_PROTOCOL_SCHEME = "ccodex-media"

const SHA256_HEX = "[a-f0-9]{64}"
const MEDIA_HASH = new RegExp(`^${SHA256_HEX}$`, "i")
const MEDIA_URL = new RegExp(`^${MEDIA_PROTOCOL_SCHEME}://(${SHA256_HEX})/?$`, "i")
const MIME_BY_EXTENSION: Partial<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
}

export function parseMediaSha256(value: unknown): string | null {
  return typeof value === "string" && MEDIA_HASH.test(value) ? value.toLowerCase() : null
}

export function parseMediaProtocolUrl(rawUrl: string): string | null {
  return MEDIA_URL.exec(rawUrl)?.[1]?.toLowerCase() ?? null
}

export function readReferencedMediaBlob(db: Db, rawHash: string): { mime: string; data: Uint8Array } | null {
  const sha256 = parseMediaSha256(rawHash)
  if (!sha256) return null
  const row = db.prepare(`
    SELECT b.mime, b.data
    FROM media_blob AS b
    WHERE b.sha256 = ?
      AND EXISTS (SELECT 1 FROM artifacts AS a WHERE a.sha256 = b.sha256)`).get(sha256) as
    | { mime: string; data: Uint8Array }
    | null
    | undefined
  return row ?? null
}

export function isAllowedArtifactPath(db: Db, filePath: unknown): filePath is string {
  if (typeof filePath !== "string" || filePath.includes("\0") || !isAbsolute(filePath)) return false
  const mime = MIME_BY_EXTENSION[extname(filePath).toLowerCase()]
  if (!mime) return false
  return Boolean(db.prepare(`
    SELECT 1 FROM artifacts
    WHERE path = ? AND mime_type = ? AND sha256 IS NULL`).get(filePath, mime))
}

export async function openAllowedMediaPath(
  db: Db,
  filePath: unknown,
  openPath: (targetPath: string) => Promise<string>,
): Promise<OpenMediaPathResult> {
  if (!isAllowedArtifactPath(db, filePath)) return { ok: false, error: "not-allowed" }
  try {
    const resolvedPath = await realpath(filePath)
    if (resolvedPath !== filePath || !(await lstat(filePath)).isFile()) {
      return { ok: false, error: "not-allowed" }
    }
    const opened = await openPath(filePath).then(error => !error, () => false)
    if (opened) return { ok: true }
    // Check for a move or deletion while the OS tried to open it
    await lstat(filePath)
    return { ok: false, error: "not-allowed" }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    return { ok: false, error: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "not-allowed" }
  }
}

export type OpenLocalFileResult = OpenMediaPathResult | { ok: true; revealed: true }

// Only passive media, text/source, and macro-free office formats open directly;
// active or unknown types (e.g. html, svg, scripts, executables) are revealed in the file manager instead.
const ALLOWED_LOCAL_FILE_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".heic",
  ".pdf",
  ".txt", ".md", ".markdown", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml", ".csv", ".tsv", ".log", ".ini", ".conf",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sql",
  ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".rtf",
])

const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:[\\/]/
const LINE_FRAGMENT_SUFFIX = /#L?\d+(?:-L?\d+)?$/i

/**
 * Resolves a Markdown local file link (file:// URL, absolute macOS/Windows path,
 * or workspace-relative path) into an OS-native absolute path. Rejects remote hosts,
 * UNC paths, and non-file URL schemes.
 */
export function resolveLocalFilePath(
  rawTarget: unknown,
  workspacePath?: unknown,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (typeof rawTarget !== "string" || rawTarget.includes("\0")) return null
  const trimmed = rawTarget.trim()
  if (!trimmed) return null

  const isWin = platform === "win32"

  if (/^file:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return null
    }
    if (parsed.protocol !== "file:") return null
    if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") return null

    let decoded: string
    try {
      decoded = decodeURIComponent(parsed.pathname)
    } catch {
      return null
    }
    if (!decoded || decoded.includes("\0")) return null

    if (isWin) {
      const stripped = /^\/[a-zA-Z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded
      const normalized = win32.normalize(stripped)
      return WINDOWS_DRIVE_PATH.test(normalized) ? normalized : null
    }

    if (!decoded.startsWith("/") || decoded.startsWith("//")) return null
    return posix.normalize(decoded)
  }

  // Reject UNC paths (\\server\share or //server/share) and non-file URL schemes
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return null
  if (!WINDOWS_DRIVE_PATH.test(trimmed) && /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) return null

  const candidate = trimmed.replace(LINE_FRAGMENT_SUFFIX, "")
  if (!candidate) return null

  if (isWin) {
    if (WINDOWS_DRIVE_PATH.test(candidate)) return win32.normalize(candidate)
    if (typeof workspacePath === "string" && !workspacePath.includes("\0") && WINDOWS_DRIVE_PATH.test(workspacePath.trim())) {
      return win32.resolve(workspacePath.trim(), candidate)
    }
    return null
  }

  if (candidate.startsWith("/")) return posix.normalize(candidate)
  if (typeof workspacePath === "string" && !workspacePath.includes("\0") && workspacePath.trim().startsWith("/")) {
    return posix.resolve(workspacePath.trim(), candidate)
  }
  return null
}

async function findRelativeFileInWorkspace(rawTarget: unknown, workspacePath: unknown): Promise<string | null> {
  if (typeof rawTarget !== "string" || typeof workspacePath !== "string") return null
  const ws = workspacePath.trim()
  const trimmed = rawTarget.trim().replace(LINE_FRAGMENT_SUFFIX, "")
  if (!ws || !trimmed || /^file:\/\//i.test(trimmed) || WINDOWS_DRIVE_PATH.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\")) {
    return null
  }
  const normalized = trimmed.replaceAll("\\", "/").replace(/^\.\//, "")
  const targetName = normalized.split("/").filter(Boolean).at(-1)
  if (!targetName) return null

  const matches = await searchWorkspaceFiles(ws, targetName, 10)
  const exact = matches.find((m) => {
    const rel = m.path.replaceAll("\\", "/").toLowerCase()
    const targetLower = normalized.toLowerCase()
    return rel === targetLower || rel.endsWith(`/${targetLower}`) || m.name.toLowerCase() === targetLower
  })
  return exact ? join(ws, exact.path) : null
}

async function openResolvedTarget(
  resolved: string,
  openPath: (targetPath: string) => Promise<string>,
  showItemInFolder: (targetPath: string) => void,
): Promise<OpenLocalFileResult> {
  const canonical = await realpath(resolved)
  if (!(await lstat(canonical)).isFile()) {
    return { ok: false, error: "not-allowed" }
  }
  const isAllowlisted =
    ALLOWED_LOCAL_FILE_EXTENSIONS.has(extname(resolved).toLowerCase()) &&
    ALLOWED_LOCAL_FILE_EXTENSIONS.has(extname(canonical).toLowerCase())
  if (!isAllowlisted) {
    showItemInFolder(canonical)
    return { ok: true, revealed: true }
  }
  const opened = await openPath(canonical).then((error) => !error, () => false)
  if (opened) return { ok: true }
  await lstat(canonical)
  return { ok: false, error: "not-allowed" }
}

export async function openLocalFilePath(
  rawTarget: unknown,
  workspacePath: unknown,
  openPath: (targetPath: string) => Promise<string>,
  showItemInFolder: (targetPath: string) => void,
): Promise<OpenLocalFileResult> {
  const resolved = resolveLocalFilePath(rawTarget, workspacePath)
  if (!resolved) return { ok: false, error: "not-allowed" }
  try {
    return await openResolvedTarget(resolved, openPath, showItemInFolder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code === "ENOENT" || code === "ENOTDIR") {
      const fallback = await findRelativeFileInWorkspace(rawTarget, workspacePath)
      if (fallback) {
        try {
          return await openResolvedTarget(fallback, openPath, showItemInFolder)
        } catch (fallbackErr) {
          const fallbackCode = (fallbackErr as NodeJS.ErrnoException | null)?.code
          return { ok: false, error: fallbackCode === "ENOENT" || fallbackCode === "ENOTDIR" ? "missing" : "not-allowed" }
        }
      }
      return { ok: false, error: "missing" }
    }
    return { ok: false, error: "not-allowed" }
  }
}
