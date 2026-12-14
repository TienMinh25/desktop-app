import { TOOL_DETAIL_CONFIG } from "../constants/toolDetail"

function truncateDetail(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim()
  if (singleLine.length <= TOOL_DETAIL_CONFIG.MAX_DETAIL_LENGTH) return singleLine
  return `${singleLine.slice(0, TOOL_DETAIL_CONFIG.MAX_DETAIL_LENGTH - 1)}…`
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === "string" && val.trim().length > 0) return val.trim()
  }
  return undefined
}

/**
 * Extracts a concise human-readable summary (file path, glob pattern, command, query, or URL)
 * from a tool call's JSON-encoded arguments string.
 */
export function formatToolDetailFromArgs(toolName: string, rawArgs?: string): string | undefined {
  if (!rawArgs) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(rawArgs)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  const args = parsed as Record<string, unknown>
  const normalized = toolName.toLowerCase()

  if (normalized === "read" || normalized === "write" || normalized === "edit" || normalized === "apply_patch") {
    const filePath = firstString(args, ["filePath", "path", "file_path", "target_file", "file"])
    if (!filePath) return undefined
    const startLine =
      typeof args.startLine === "number" ? args.startLine : typeof args.offset === "number" ? args.offset : undefined
    const endLine = typeof args.endLine === "number" ? args.endLine : undefined
    if (startLine !== undefined && endLine !== undefined) {
      return truncateDetail(`${filePath}:${startLine}-${endLine}`)
    }
    if (startLine !== undefined) {
      return truncateDetail(`${filePath}:${startLine}`)
    }
    return truncateDetail(filePath)
  }

  if (normalized === "glob") {
    const pattern = firstString(args, ["pattern", "glob"])
    const dir = firstString(args, ["path", "dir", "directory", "cwd"])
    if (pattern && dir) return truncateDetail(`${pattern} (${dir})`)
    if (pattern) return truncateDetail(pattern)
  }

  if (normalized === "grep" || normalized === "search") {
    const query = firstString(args, ["pattern", "query", "regex", "search"])
    const dir = firstString(args, ["path", "include", "file"])
    if (query && dir) return truncateDetail(`"${query}" in ${dir}`)
    if (query) return truncateDetail(`"${query}"`)
  }

  if (normalized === "shell" || normalized === "bash") {
    const command = firstString(args, ["command", "cmd", "script"])
    if (command) return truncateDetail(command)
  }

  if (normalized === "webfetch") {
    const url = firstString(args, ["url", "uri"])
    if (url) return truncateDetail(url)
  }

  if (normalized === "skill") {
    const name = firstString(args, ["name", "skill"])
    if (name) return truncateDetail(name)
  }

  if (normalized === "lsp") {
    const op = firstString(args, ["operation", "action"])
    const filePath = firstString(args, ["filePath", "path", "file"])
    if (op && filePath) return truncateDetail(`${op} · ${filePath}`)
    if (filePath) return truncateDetail(filePath)
    if (op) return truncateDetail(op)
  }

  const fallback = firstString(args, ["filePath", "path", "pattern", "command", "query", "url", "name"])
  return fallback ? truncateDetail(fallback) : undefined
}

/**
 * Extracts a compact preview from a tool's output string so large outputs
 * never bloat IPC payloads or break card layout.
 */
export function formatToolOutputPreview(rawOutput: unknown): string | undefined {
  if (typeof rawOutput !== "string") return undefined
  const cleaned = rawOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line !== "stdout:" && line !== "stderr:" && line !== "(empty)")
    .slice(0, 3)
    .join(" · ")
  if (!cleaned) return undefined
  if (cleaned.length <= TOOL_DETAIL_CONFIG.MAX_OUTPUT_PREVIEW_LENGTH) return cleaned
  return `${cleaned.slice(0, TOOL_DETAIL_CONFIG.MAX_OUTPUT_PREVIEW_LENGTH - 1)}…`
}
