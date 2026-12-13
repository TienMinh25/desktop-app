import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { configureConnection, migrate, userVersion, type Db } from "../../../src/infrastructure/db/sqlite"
import { enqueue, getDepartmentId, purgeExpired, RETENTION_DAYS, type MetricEvent } from "../../../src/desktop/main/metrics/store"

function memoryDb(): Db {
  const db = new Database(":memory:") as unknown as Db
  configureConnection(db)
  migrate(db)
  db.exec("INSERT INTO projects (id, key, name, fetched_at, department_id) VALUES (42, 'P42', 'Known', 0, 7), (43, 'P43', 'Unknown', 0, NULL)")
  return db
}

function promptFor(projectId = 42, eventId = "e1"): MetricEvent {
  return { event_id: eventId, kind: "prompt", project_id: projectId, model_name: "m", count: 1, occurred_at: "2026-12-12T02:59:00.000Z", detail_json: null }
}

function payload(db: Db, eventId = "e1"): MetricEvent {
  const row = db.prepare("SELECT payload_json FROM metric_outbox WHERE event_id = ?").get(eventId) as { payload_json: string }
  return JSON.parse(row.payload_json) as MetricEvent
}

function evidence(db: Db, id: string, createdAt: number, projectId = 42) {
  db.prepare("INSERT INTO ai_edits (id, project_id, request_id, call_id, model_name, file_path, line_hashes, ai_lines, created_at) VALUES (?, ?, ?, ?, 'm', '/repo/a.ts', '[]', '[]', ?)").run(id, projectId, id, id, createdAt)
  db.prepare("INSERT INTO counted_lines (line_id, counted_at) VALUES (?, ?)").run(id, createdAt)
}

test("getDepartmentId returns known departments and null for missing departments or projects", () => {
  const db = memoryDb()
  expect(getDepartmentId(db, 42)).toBe(7)
  expect(getDepartmentId(db, 43)).toBeNull()
  expect(getDepartmentId(db, 999)).toBeNull()
  db.exec("UPDATE projects SET department_id = 9 WHERE id = 42")
  expect(getDepartmentId(db, 42)).toBe(9)
  db.close()
})

test("migrate creates the four metric tables and department_id at version 4", () => {
  const db = memoryDb()
  expect(userVersion(db)).toBe(4)
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name)
  expect(names).toEqual(expect.arrayContaining(["ai_edits", "watched_repos", "counted_lines", "metric_outbox"]))
  expect(db.prepare("SELECT name FROM pragma_table_info('projects') WHERE name = 'department_id'").get()).toEqual({ name: "department_id" })
  expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'counted_lines_by_time'").get()).toEqual({ name: "counted_lines_by_time" })
  db.close()
})

test("enqueue fills known departments, omits unknown ones and preserves explicit snapshots", () => {
  const db = memoryDb()
  const event = promptFor()
  enqueue(db, event, 1)
  expect(payload(db)).toEqual({ ...event, department_unit_id: 7 })
  expect(event).not.toHaveProperty("department_unit_id")
  enqueue(db, promptFor(43, "unknown"), 1)
  expect(payload(db, "unknown")).not.toHaveProperty("department_unit_id")
  enqueue(db, { ...promptFor(42, "explicit"), department_unit_id: 9 }, 1)
  expect(payload(db, "explicit").department_unit_id).toBe(9)
  db.exec("UPDATE projects SET department_id = 11 WHERE id = 42")
  expect(payload(db).department_unit_id).toBe(7)
  db.close()
})

test("enqueue ignores duplicate event IDs without replacing payload or timestamp", () => {
  const db = memoryDb()
  expect(enqueue(db, promptFor(), 1)).toBe(true)
  expect(enqueue(db, { ...promptFor(), count: 2 }, 2)).toBe(false)
  expect(db.prepare("SELECT count(*) AS n FROM metric_outbox").get()).toEqual({ n: 1 })
  expect(payload(db).count).toBe(1)
  expect(db.prepare("SELECT status, attempts, last_error, created_at FROM metric_outbox").get()).toEqual({ status: "pending", attempts: 0, last_error: null, created_at: 1 })
  db.close()
})

test("ai_edits rejects an unknown project and a referenced project cannot be deleted", () => {
  const db = memoryDb()
  expect(() => evidence(db, "invalid", 0, 999)).toThrow(/FOREIGN KEY/)
  evidence(db, "valid", 0)
  expect(() => db.exec("DELETE FROM projects WHERE id = 42")).toThrow(/FOREIGN KEY/)
  db.close()
})

test("purgeExpired drops old evidence and rejected events while retaining pending and boundary rows", () => {
  const db = memoryDb()
  expect(RETENTION_DAYS).toBe(15)
  const day = 86_400_000
  evidence(db, "old", 0)
  evidence(db, "boundary", day)
  enqueue(db, promptFor(42, "pending"), 0)
  enqueue(db, promptFor(42, "rejected-old"), 0)
  enqueue(db, promptFor(42, "rejected-boundary"), day)
  db.exec("UPDATE metric_outbox SET status = 'rejected' WHERE event_id LIKE 'rejected-%'")
  purgeExpired(db, 16 * day)
  expect(db.prepare("SELECT id FROM ai_edits").all()).toEqual([{ id: "boundary" }])
  expect(db.prepare("SELECT line_id FROM counted_lines").all()).toEqual([{ line_id: "boundary" }])
  expect(db.prepare("SELECT event_id FROM metric_outbox ORDER BY event_id").all()).toEqual([{ event_id: "pending" }, { event_id: "rejected-boundary" }])
  purgeExpired(db, 16 * day, 1)
  expect(db.prepare("SELECT count(*) AS n FROM ai_edits").get()).toEqual({ n: 0 })
  expect(db.prepare("SELECT count(*) AS n FROM counted_lines").get()).toEqual({ n: 0 })
  expect(db.prepare("SELECT event_id FROM metric_outbox").all()).toEqual([{ event_id: "pending" }])
  db.close()
})
