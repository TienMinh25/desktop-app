import { PROMPT_EDITOR_CONFIG } from "../../../../../constants"

function parseCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ""
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      cells.push(current.trim())
      current = ""
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

function normalizeRows(rawRows: string[][]): string[][] | null {
  const nonEmpty = rawRows.filter((row) => row.some((cell) => cell.trim().length > 0))
  if (nonEmpty.length < 2) return null
  const colCount = Math.max(...nonEmpty.map((r) => r.length))
  if (colCount < 2) return null
  return nonEmpty.map((row) => {
    const padded = [...row]
    while (padded.length < colCount) padded.push("")
    return padded
  })
}

/**
 * Extracts tabular data from clipboard HTML (`<table>`) or plain text (TSV/CSV).
 * Returns null if the clipboard payload is not a multi-cell table.
 */
export function extractPastedTable(html: string, plainText: string): string[][] | null {
  if (html && /<table[\s>]/i.test(html)) {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html")
      const table = doc.querySelector("table")
      if (table) {
        const rows = Array.from(table.querySelectorAll("tr")).map((tr) =>
          Array.from(tr.querySelectorAll("th, td")).map((cell) =>
            (cell.textContent ?? "").replace(/\s+/g, " ").trim(),
          ),
        )
        const normalized = normalizeRows(rows)
        if (normalized) return normalized
      }
    } catch {
      // Fall through to TSV/CSV detection
    }
  }

  const lines = plainText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0)
  if (lines.length < 2) return null

  // TSV (Excel / Google Sheets plain-text copy)
  if (lines.filter((line) => line.includes("\t")).length >= 2) {
    const tsvRows = lines.map((line) => line.split("\t").map((cell) => cell.trim()))
    const normalized = normalizeRows(tsvRows)
    if (normalized) return normalized
  }

  // CSV
  const csvRows = lines.map(parseCsvLine)
  const firstCols = csvRows[0]?.length ?? 0
  if (firstCols >= 2 && csvRows.every((row) => row.length === firstCols)) {
    return normalizeRows(csvRows)
  }

  return null
}

export function tableRowsToMarkdown(rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return ""
  const formatRow = (row: readonly string[]) =>
    `| ${row.map((cell) => cell.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim()).join(" | ")} |`
  const header = formatRow(rows[0]!)
  const separator = `| ${rows[0]!.map(() => "---").join(" | ")} |`
  const body = rows.slice(1).map(formatRow)
  return [header, separator, ...body].join("\n")
}

export function parseMarkdownTable(markdown: string): string[][] | null {
  const lines = markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|") && line.endsWith("|"))
  if (lines.length < 2) return null

  const splitRow = (line: string): string[] => {
    const inner = line.slice(1, -1)
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim())
  }

  const isSeparator = (line: string): boolean =>
    /^\|\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|$/.test(line)

  const rows: string[][] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (i === 1 && isSeparator(line)) continue
    rows.push(splitRow(line))
  }
  return normalizeRows(rows)
}

export function createInlineTableElement(
  rows: readonly (readonly string[])[],
  wrapperClass: string,
): HTMLDivElement {
  const markdown = tableRowsToMarkdown(rows)
  const wrapper = document.createElement("div")
  wrapper.contentEditable = "false"
  wrapper.dataset.markdownTable = markdown
  wrapper.className = wrapperClass

  const table = document.createElement("table")
  const tbody = document.createElement("tbody")
  rows.forEach((row, rowIndex) => {
    const tr = document.createElement("tr")
    row.forEach((cell) => {
      const el = document.createElement(rowIndex === 0 ? "th" : "td")
      el.textContent = cell
      tr.appendChild(el)
    })
    tbody.appendChild(tr)
  })
  table.appendChild(tbody)
  wrapper.appendChild(table)
  return wrapper
}

export function isLongPlainText(text: string): boolean {
  if (!text) return false
  if (text.length > PROMPT_EDITOR_CONFIG.LONG_PASTE_CHAR_THRESHOLD) return true
  const lineCount = text.split(/\r?\n/).length
  return lineCount > PROMPT_EDITOR_CONFIG.LONG_PASTE_LINE_THRESHOLD
}

export function buildLongPasteTitle(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .find((line) => line.length > 0) ?? "Pasted text"
  if (firstLine.length <= 24) return firstLine
  return `${firstLine.slice(0, 22).trimEnd()}...`
}
