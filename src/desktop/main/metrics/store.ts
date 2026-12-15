import type { Db } from "../../../infrastructure/db/sqlite"

export type MetricKind = "prompt" | "code_generated" | "content_generated" | "code_submitted"

export interface SubmittedDetail {
  repository_id: string
  commits: Array<{
    commit_hash: string
    submitted_lines: number
    model_breakdown: Array<{ model_name: string; lines: number }>
  }>
}

export interface MetricEvent {
  event_id: string
  kind: MetricKind
  project_id: number
  department_unit_id?: number
  model_name: string | null
  count: number
  occurred_at: string
  detail_json: SubmittedDetail | null
}

export const RETENTION_DAYS = 15

export function getDepartmentId(db: Db, projectId: number): number | null {
  const row = db.prepare("SELECT department_id FROM projects WHERE id = ?").get(projectId) as { department_id: number | null } | undefined
  return row?.department_id ?? null
}

export function enqueue(db: Db, event: MetricEvent, now = Date.now()): boolean {
  const departmentId = event.department_unit_id === undefined
    ? getDepartmentId(db, event.project_id)
    : event.department_unit_id
  const payload = departmentId === null ? event : { ...event, department_unit_id: departmentId }
  const result = db.prepare("INSERT OR IGNORE INTO metric_outbox (event_id, payload_json, created_at) VALUES (?, ?, ?)")
    .run(event.event_id, JSON.stringify(payload), now)
  return result.changes === 1
}

export function purgeExpired(db: Db, now = Date.now(), days = RETENTION_DAYS): void {
  const cutoff = now - days * 86_400_000
  db.transaction(() => {
    db.prepare("DELETE FROM ai_edits WHERE created_at < ?").run(cutoff)
    db.prepare("DELETE FROM counted_lines WHERE counted_at < ?").run(cutoff)
    db.prepare("DELETE FROM metric_outbox WHERE status = 'rejected' AND created_at < ?").run(cutoff)
  }).immediate()
}
