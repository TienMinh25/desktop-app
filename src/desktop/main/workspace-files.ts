import { readdir, stat } from "node:fs/promises"
import { isAbsolute, join, relative, resolve } from "node:path"

export interface WorkspaceFileMatch {
  path: string
  name: string
  dir: string
  kind?: "file" | "folder"
  mtimeMs?: number
}

export interface WorkspaceEntry {
  path: string
  name: string
  dir: string
  kind: "file" | "folder"
  mtimeMs: number
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "out",
  "build",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".idea",
  ".vscode",
])

const MAX_ENTRIES_VISITED = 6000
const DEFAULT_LIMIT = 25

function scoreMatch(relativePath: string, name: string, queryLower: string): number | null {
  if (!queryLower) return 100
  const nameLower = name.toLowerCase()
  const pathLower = relativePath.toLowerCase()
  if (nameLower === queryLower) return 0
  if (nameLower.startsWith(queryLower)) return 10 + nameLower.length
  if (nameLower.includes(queryLower)) return 30 + nameLower.indexOf(queryLower)
  if (pathLower.includes(queryLower)) return 60 + pathLower.indexOf(queryLower)

  // Fuzzy subsequence match on relative path
  let qi = 0
  for (let pi = 0; pi < pathLower.length && qi < queryLower.length; pi += 1) {
    if (pathLower[pi] === queryLower[qi]) qi += 1
  }
  return qi === queryLower.length ? 120 + pathLower.length : null
}

export async function searchWorkspaceFiles(
  workspacePath: unknown,
  rawQuery: unknown,
  limit = DEFAULT_LIMIT,
): Promise<WorkspaceFileMatch[]> {
  if (typeof workspacePath !== "string" || workspacePath.includes("\0")) return []
  const root = workspacePath.trim()
  if (!root || !isAbsolute(root)) return []

  const queryLower = typeof rawQuery === "string" ? rawQuery.trim().toLowerCase() : ""
  const maxResults = Math.max(1, Math.min(limit, 50))
  const queue: Array<{ absDir: string; relDir: string }> = [{ absDir: root, relDir: "" }]
  const scored: Array<{ score: number; mtimeMs: number; item: WorkspaceFileMatch }> = []
  let visited = 0

  while (queue.length > 0 && visited < MAX_ENTRIES_VISITED) {
    const current = queue.shift()!
    let entries
    try {
      entries = await readdir(current.absDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      visited += 1
      if (visited > MAX_ENTRIES_VISITED) break
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        const nextRel = current.relDir ? `${current.relDir}/${entry.name}` : entry.name
        queue.push({ absDir: join(current.absDir, entry.name), relDir: nextRel })
      } else if (entry.isFile()) {
        const relPath = current.relDir ? `${current.relDir}/${entry.name}` : entry.name
        const score = scoreMatch(relPath, entry.name, queryLower)
        if (score !== null) {
          let mtimeMs = 0
          try {
            mtimeMs = (await stat(join(current.absDir, entry.name))).mtimeMs
          } catch {
            // Keep 0 when stat fails
          }
          scored.push({
            score,
            mtimeMs,
            item: { path: relPath, name: entry.name, dir: current.relDir },
          })
          // Short-circuit early when browsing with empty query
          if (!queryLower && scored.length >= maxResults * 3) {
            visited = MAX_ENTRIES_VISITED
            break
          }
        }
      }
    }
  }

  scored.sort((a, b) => a.score - b.score || b.mtimeMs - a.mtimeMs || a.item.path.localeCompare(b.item.path))
  return scored.slice(0, maxResults).map((entry) => entry.item)
}

/**
 * Lists direct files and non-ignored sub-folders inside `workspacePath` (or `subDir`),
 * sorted by modified time from newest to oldest.
 */
export async function listWorkspaceEntries(
  workspacePath: unknown,
  rawSubDir: unknown = "",
  limit = 100,
): Promise<WorkspaceEntry[]> {
  if (typeof workspacePath !== "string" || workspacePath.includes("\0")) return []
  const root = workspacePath.trim()
  if (!root || !isAbsolute(root)) return []

  const subDir = typeof rawSubDir === "string" ? rawSubDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") : ""
  if (subDir.includes("\0")) return []

  const resolvedRoot = resolve(root)
  const targetDir = subDir ? resolve(resolvedRoot, subDir) : resolvedRoot
  const relFromRoot = relative(resolvedRoot, targetDir)
  if (relFromRoot.startsWith("..") || isAbsolute(relFromRoot)) return []

  let dirents
  try {
    dirents = await readdir(targetDir, { withFileTypes: true })
  } catch {
    return []
  }

  const maxResults = Math.max(1, Math.min(limit, 200))
  const candidates: WorkspaceEntry[] = []

  await Promise.all(
    dirents.map(async (entry) => {
      const isDir = entry.isDirectory()
      const isFile = entry.isFile()
      if (!isDir && !isFile) return
      if (isDir && IGNORED_DIRS.has(entry.name)) return

      const fullPath = join(targetDir, entry.name)
      let mtimeMs = 0
      try {
        mtimeMs = (await stat(fullPath)).mtimeMs
      } catch {
        // Keep 0 when stat fails
      }

      const relPath = subDir ? `${subDir}/${entry.name}` : entry.name
      candidates.push({
        path: relPath,
        name: entry.name,
        dir: subDir,
        kind: isDir ? "folder" : "file",
        mtimeMs,
      })
    }),
  )

  candidates.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1
    const timeDiff = Math.floor(b.mtimeMs / 1000) - Math.floor(a.mtimeMs / 1000)
    return timeDiff || a.name.localeCompare(b.name)
  })
  return candidates.slice(0, maxResults)
}
