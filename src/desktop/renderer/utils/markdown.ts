export type TableAlignment = "left" | "center" | "right"

export interface MarkdownListItem {
  text: string
  checked?: boolean
  children?: MarkdownListNode
}

export interface MarkdownListNode {
  type: "ul" | "ol"
  start?: number
  items: MarkdownListItem[]
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: "code"; lang: string; code: string }
  | MarkdownListNode
  | { type: "blockquote"; lines: string[] }
  | { type: "table"; headers: string[]; alignments: TableAlignment[]; rows: string[][] }
  | { type: "hr" }
  | { type: "paragraph"; lines: string[] }

const LIST_ITEM_REGEX = /^(\s*)([-*+]|\d+\.)\s+(.*)$/
const TASK_PREFIX_REGEX = /^\[( |x|X)\]\s+(.*)$/

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  return /^\|?(\s*:?-{1,}:?\s*\|)+\s*(:?-{1,}:?\s*\|?)?$/.test(trimmed)
}

function isTableStart(lines: readonly string[], index: number): boolean {
  const current = lines[index]?.trim() ?? ""
  return current.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]!)
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  return trimmed.split("|").map((cell) => cell.trim())
}

function parseTableAlignments(separatorLine: string): TableAlignment[] {
  return splitTableRow(separatorLine).map((cell) => {
    const left = cell.startsWith(":")
    const right = cell.endsWith(":")
    if (left && right) return "center"
    if (right) return "right"
    return "left"
  })
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
): { node: MarkdownListNode; nextIndex: number } {
  const firstMatch = LIST_ITEM_REGEX.exec(lines[startIndex]!)!
  const firstMarker = firstMatch[2]!
  const isOrdered = /^\d+\.$/.test(firstMarker)
  const items: MarkdownListItem[] = []
  let i = startIndex

  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      // Allow single blank line between list items if next non-empty line continues at >= baseIndent
      const next = lines[i + 1]
      const nextMatch = next ? LIST_ITEM_REGEX.exec(next) : null
      if (nextMatch && nextMatch[1]!.length >= baseIndent) {
        i += 1
        continue
      }
      break
    }

    const match = LIST_ITEM_REGEX.exec(line)
    if (!match) break

    const indent = match[1]!.length
    if (indent < baseIndent) break

    if (indent > baseIndent) {
      // Nested child list belongs to previous item
      if (items.length > 0) {
        const nested = parseListBlock(lines, i, indent)
        items[items.length - 1]!.children = nested.node
        i = nested.nextIndex
        continue
      }
    }

    const marker = match[2]!
    const itemIsOrdered = /^\d+\.$/.test(marker)
    if (indent === baseIndent && itemIsOrdered !== isOrdered) {
      break
    }

    let rawText = match[3] ?? ""
    let checked: boolean | undefined
    const taskMatch = TASK_PREFIX_REGEX.exec(rawText)
    if (!itemIsOrdered && taskMatch) {
      checked = taskMatch[1]!.toLowerCase() === "x"
      rawText = taskMatch[2] ?? ""
    }

    items.push({
      text: rawText,
      ...(checked !== undefined ? { checked } : {}),
    })
    i += 1
  }

  return {
    node: {
      type: isOrdered ? "ol" : "ul",
      ...(isOrdered ? { start: Number.parseInt(firstMarker, 10) || 1 } : {}),
      items,
    },
    nextIndex: i,
  }
}

export function isSafeMarkdownUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
  } catch {
    return false
  }
}

export function isLocalFileLink(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || /^(\s*#|javascript:|data:|vbscript:)/i.test(trimmed)) return false
  if (/[*?]/.test(trimmed)) return false
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return true
  if (/^file:\/\//i.test(trimmed)) return true
  return !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)
}

/** Parses Markdown text into typed block nodes (0-dependency, streaming-safe). */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: MarkdownBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block (``` or ~~~, supports unclosed blocks while streaming)
    const fenceMatch = /^(`{3,}|~{3,})([^\s`~]*)\s*$/.exec(trimmed)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]![0]!
      const fenceLen = fenceMatch[1]!.length
      const lang = fenceMatch[2] ?? ""
      const closeRegex = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`)
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !closeRegex.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!)
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ type: "code", lang, code: codeLines.join("\n") })
      continue
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" })
      i += 1
      continue
    }

    // Heading (# to ######)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6
      blocks.push({
        type: "heading",
        level,
        text: headingMatch[2]!.trim().replace(/\s+#+\s*$/, ""),
      })
      i += 1
      continue
    }

    // Markdown table
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(line)
      const alignments = parseTableAlignments(lines[i + 1]!)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim().includes("|")) {
        rows.push(splitTableRow(lines[i]!))
        i += 1
      }
      blocks.push({ type: "table", headers, alignments, rows })
      continue
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i]!.trim())) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""))
        i += 1
      }
      blocks.push({ type: "blockquote", lines: quoteLines })
      continue
    }

    // Ordered / Unordered / Task list (with nesting)
    const listMatch = LIST_ITEM_REGEX.exec(line)
    if (listMatch) {
      const parsed = parseListBlock(lines, i, listMatch[1]!.length)
      blocks.push(parsed.node)
      i = parsed.nextIndex
      continue
    }

    // Paragraph (collect until blank line or next block construct)
    const paraLines: string[] = []
    while (i < lines.length) {
      const current = lines[i]!
      const curTrim = current.trim()
      if (
        !curTrim ||
        /^(`{3,}|~{3,})/.test(curTrim) ||
        /^#{1,6}\s+/.test(curTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        LIST_ITEM_REGEX.test(current) ||
        isTableStart(lines, i)
      ) {
        break
      }
      paraLines.push(current)
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines })
    }
  }

  return blocks
}
