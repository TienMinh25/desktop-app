import { createHash } from "node:crypto"

// Normalize CRLF and CR to LF and drop trailing newlines
export function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")
  return normalized === "" ? [] : normalized.split("\n")
}

// Trim before hashing so re-indenting keeps the same hash
export function hashLine(line: string): string {
  return createHash("sha256").update(line.trim()).digest("hex")
}

export function countAnswerLines(text: string): number {
  return splitLines(text).filter((line) => line.trim() !== "").length
}

// Deterministic UUID-shaped ID to deduplicate outbox rows
export function stableId(...parts: string[]): string {
  const h = createHash("sha256").update(parts.join("\0")).digest("hex")
  // Backend only accepts UUID v4, so set the version and variant digits
  const variant = ((parseInt(h.charAt(16), 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

// Match git path casing and separators on Windows
export function normalizeFilePath(path: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? path.replace(/\\/g, "/").toLowerCase() : path
}

export { matchLines } from "./match-lines"
