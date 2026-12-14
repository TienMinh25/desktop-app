import { describe, expect, test } from "bun:test"
import {
  buildLongPasteTitle,
  extractPastedTable,
  isLongPlainText,
  parseMarkdownTable,
  tableRowsToMarkdown,
} from "../../src/desktop/renderer/pages/WorkspacePage/components/PromptBar/utils/table-paste"

describe("table-paste utilities", () => {
  test("extractPastedTable parses TSV from Excel clipboard", () => {
    const tsv = "Name\tRole\tStatus\nAlice\tDev\tActive\nBob\tQA\tDone"
    expect(extractPastedTable("", tsv)).toEqual([
      ["Name", "Role", "Status"],
      ["Alice", "Dev", "Active"],
      ["Bob", "QA", "Done"],
    ])
  })

  test("extractPastedTable parses quoted CSV", () => {
    const csv = 'Feature,Description\n"Auth, Login","Handles SSO | POA"\n"Chat","Streams output"'
    expect(extractPastedTable("", csv)).toEqual([
      ["Feature", "Description"],
      ["Auth, Login", "Handles SSO | POA"],
      ["Chat", "Streams output"],
    ])
  })

  test("tableRowsToMarkdown and parseMarkdownTable round-trip table rows", () => {
    const rows = [
      ["Col 1", "Col 2"],
      ["Value | A", "Value B"],
      ["Row 2", "Done"],
    ]
    const md = tableRowsToMarkdown(rows)
    expect(md).toBe("| Col 1 | Col 2 |\n| --- | --- |\n| Value \\| A | Value B |\n| Row 2 | Done |")
    expect(parseMarkdownTable(md)).toEqual(rows)
  })

  test("isLongPlainText and buildLongPasteTitle handle threshold and title extraction", () => {
    expect(isLongPlainText("short text")).toBe(false)
    expect(isLongPlainText("a".repeat(1201))).toBe(true)
    expect(isLongPlainText(Array.from({ length: 16 }, (_, i) => `line ${i}`).join("\n"))).toBe(true)
    expect(buildLongPasteTitle("   UC_04-PROMPT   Streaming & Context\nMore details")).toBe(
      "UC_04-PROMPT Streaming...",
    )
  })
})
