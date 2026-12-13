import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  METRIC_EVENT_TYPES,
  type FileWrittenMetric,
  type TurnFinishedMetric,
  type TurnStartedMetric,
} from "../../../src/contracts/metric-events"
import { handleHarnessEvent, type AiLine } from "../../../src/desktop/main/metrics/harness-events"
import { matchBudget } from "../../../src/desktop/main/metrics/match-lines"
import { purgeExpired, type MetricEvent } from "../../../src/desktop/main/metrics/store"
import { configureConnection, migrate, type Db } from "../../../src/infrastructure/db/sqlite"

const NOW = "2026-12-12T03:00:00.000Z"

let db: Db

beforeEach(() => {
  db = new Database(":memory:") as unknown as Db
  configureConnection(db)
  migrate(db)
  db.exec("INSERT INTO projects (id, key, name, fetched_at, department_id) VALUES (42, 'P42', 'Alpha', 0, 7)")
})

afterEach(() => {
  db.close()
})

function outbox(conn: Db): MetricEvent[] {
  const rows = conn.prepare("SELECT payload_json FROM metric_outbox ORDER BY rowid ASC").all() as { payload_json: string }[]
  return rows.map((row) => JSON.parse(row.payload_json) as MetricEvent)
}

function aiEdits(conn: Db): Array<{ file_path: string; line_hashes: string[]; ai_lines: AiLine[] }> {
  const rows = conn.prepare("SELECT file_path, line_hashes, ai_lines FROM ai_edits ORDER BY rowid ASC").all() as Array<{
    file_path: string
    line_hashes: string
    ai_lines: string
  }>
  return rows.map((row) => ({
    file_path: row.file_path,
    line_hashes: JSON.parse(row.line_hashes) as string[],
    ai_lines: JSON.parse(row.ai_lines) as AiLine[],
  }))
}

function started(overrides: Partial<TurnStartedMetric> = {}): TurnStartedMetric {
  return {
    type: METRIC_EVENT_TYPES.TURN_STARTED,
    requestId: "r1",
    sessionId: "s1",
    projectId: 42,
    modelName: "deepseek-v3",
    occurredAt: NOW,
    ...overrides,
  }
}

function written(overrides: Partial<FileWrittenMetric> = {}): FileWrittenMetric {
  return {
    type: METRIC_EVENT_TYPES.FILE_WRITTEN,
    requestId: "r1",
    callId: "c1",
    projectId: 42,
    modelName: "deepseek-v3",
    filePath: "/w/app.ts",
    before: "",
    after: "const x = 1\n",
    occurredAt: NOW,
    ...overrides,
  }
}

function finished(overrides: Partial<TurnFinishedMetric> = {}): TurnFinishedMetric {
  return {
    type: METRIC_EVENT_TYPES.TURN_FINISHED,
    requestId: "r1",
    projectId: 42,
    modelName: "deepseek-v3",
    status: "completed",
    finalAnswer: "done",
    occurredAt: NOW,
    ...overrides,
  }
}

function lines(count: number): string {
  return Array.from({ length: count }, (_, i) => `line ${i}`).join("\n")
}

function editThreeAddFive(text: string): string {
  const arr = text.split("\n")
  arr[10] = "edited 10"
  arr[50] = "edited 50"
  arr[90] = "edited 90"
  arr.push("added 1", "added 2", "added 3", "added 4", "added 5")
  return arr.join("\n")
}

test("turn started adds one prompt event with count 1 and the project's department", () => {
  handleHarnessEvent(db, started({ requestId: "r1" }))
  expect(outbox(db)).toEqual([
    expect.objectContaining({
      kind: "prompt",
      project_id: 42,
      department_unit_id: 7,
      model_name: "deepseek-v3",
      count: 1,
      detail_json: null,
    }),
  ])
})

test("a new 15 line file adds a code_generated event with count 15", () => {
  handleHarnessEvent(db, written({ before: "", after: lines(15) }))
  expect(outbox(db)[0]).toMatchObject({ kind: "code_generated", count: 15, model_name: "deepseek-v3", detail_json: null })
  expect(aiEdits(db)).toHaveLength(1)
})

test("editing 3 lines and adding 5 in a 100 line file counts 8", () => {
  handleHarnessEvent(db, written({ before: lines(100), after: editThreeAddFive(lines(100)) }))
  expect(outbox(db)[0]?.count).toBe(8)
})

test("an AI line kept by a later edit keeps its id and model", () => {
  handleHarnessEvent(db, written({ callId: "c1", modelName: "m1", before: "", after: "a\nb" }))
  handleHarnessEvent(db, written({ callId: "c2", modelName: "m2", before: "a\nb", after: "a\nb\nc" }))
  const [first, second] = aiEdits(db).map((e) => e.ai_lines)
  expect(second?.find((l) => l.line === 0)).toEqual(first?.find((l) => l.line === 0))
  expect(second?.find((l) => l.line === 2)?.model_name).toBe("m2")
})

test("a line the dev changed between two AI writes is no longer AI", () => {
  handleHarnessEvent(db, written({ callId: "c1", before: "", after: "a\nb" }))
  handleHarnessEvent(db, written({ callId: "c2", before: "a\nB", after: "a\nB\nc" }))
  expect(aiEdits(db)[1]?.ai_lines.map((l) => l.line)).toEqual([0, 2])
})

test("the same file event twice creates one row", () => {
  handleHarnessEvent(db, written({ callId: "c1" }))
  handleHarnessEvent(db, written({ callId: "c1" }))
  expect(outbox(db)).toHaveLength(1)
  expect(aiEdits(db)).toHaveLength(1)
})

test("a too large file is skipped", () => {
  handleHarnessEvent(db, written({ tooLarge: true, before: undefined, after: undefined }))
  expect(outbox(db)).toEqual([])
  expect(aiEdits(db)).toEqual([])
})

test("a moved file carries the AI lines of its source", () => {
  handleHarnessEvent(db, written({ callId: "c1", filePath: "/w/a.ts", before: "", after: "x\ny" }))
  handleHarnessEvent(db, written({ callId: "c2", filePath: "/w/b.ts", sourcePath: "/w/a.ts", before: "x\ny", after: "x\ny" }))
  const edits = aiEdits(db)
  expect(edits[1]?.ai_lines).toEqual(edits[0]?.ai_lines)
  expect(outbox(db).filter((e) => e.kind === "code_generated")).toHaveLength(1)
})

test("a completed turn adds a content_generated event with the non blank answer lines", () => {
  handleHarnessEvent(db, finished({ status: "completed", finalAnswer: "a\n\nb\nc" }))
  expect(outbox(db)[0]).toMatchObject({ kind: "content_generated", count: 3, model_name: "deepseek-v3", detail_json: null })
})

test("a completed turn with an empty answer adds no event", () => {
  handleHarnessEvent(db, finished({ status: "completed", finalAnswer: "" }))
  expect(outbox(db)).toEqual([])
})

test("a failed or stopped turn adds no answer event", () => {
  handleHarnessEvent(db, finished({ status: "failed", finalAnswer: "" }))
  handleHarnessEvent(db, finished({ status: "stopped", finalAnswer: "partial" }))
  expect(outbox(db)).toEqual([])
})

test("carrying over an AI line refreshes counted_at so purgeExpired keeps it", () => {
  const day = 86_400_000
  const day0 = 1_000_000
  handleHarnessEvent(db, written({ callId: "c1", before: "", after: "keep\ndrop" }), day0)
  const firstLines = aiEdits(db)[0]!.ai_lines
  const keptId = firstLines.find((l) => l.line === 0)!.id
  const uncarriedId = firstLines.find((l) => l.line === 1)!.id
  db.prepare("INSERT INTO counted_lines (line_id, counted_at) VALUES (?, ?)").run(keptId, day0)
  db.prepare("INSERT INTO counted_lines (line_id, counted_at) VALUES (?, ?)").run(uncarriedId, day0)

  handleHarnessEvent(db, written({ callId: "c2", before: "keep\ndrop", after: "keep\nadded" }), day0 + 14 * day)
  purgeExpired(db, day0 + 16 * day)

  const rows = db.prepare("SELECT line_id, counted_at FROM counted_lines ORDER BY line_id").all() as Array<{
    line_id: string
    counted_at: number
  }>
  expect(rows).toEqual([{ line_id: keptId, counted_at: day0 + 14 * day }])
})

test("inexact before-after match skips writing evidence and outbox event", () => {
  const heavyA = Array.from({ length: 200 }, (_, i) => `line ${i % 3}`).join("\n")
  const heavyB = Array.from({ length: 200 }, (_, i) => `line ${(i * 2 + (i >> 2)) % 3}`).join("\n")
  const prev = matchBudget.maxWork
  matchBudget.maxWork = 10
  try {
    handleHarnessEvent(db, written({ callId: "c1", before: heavyA, after: heavyB }))
  } finally {
    matchBudget.maxWork = prev
  }
  expect(aiEdits(db)).toEqual([])
  expect(outbox(db)).toEqual([])
})

test("inexact carry-over match skips writing evidence and outbox event", () => {
  const heavyA = Array.from({ length: 200 }, (_, i) => `line ${i % 3}`).join("\n")
  const heavyB = Array.from({ length: 200 }, (_, i) => `line ${(i * 2 + (i >> 2)) % 3}`).join("\n")
  handleHarnessEvent(db, written({ callId: "c1", before: "", after: heavyA }))
  const prev = matchBudget.maxWork
  matchBudget.maxWork = 10
  try {
    handleHarnessEvent(db, written({ callId: "c2", before: heavyB, after: `${heavyB}\nnew line` }))
  } finally {
    matchBudget.maxWork = prev
  }
  expect(aiEdits(db)).toHaveLength(1)
  expect(outbox(db)).toHaveLength(1)
})
