import type { Response } from "undici-types"
import type { Db } from "../../../infrastructure/db/sqlite"
import { AuthenticationExpiredError, type BackendHttpClient } from "../../../infrastructure/http/backend-http-client"
import { AuthServiceError } from "../auth-service"
import { getDepartmentId, type MetricEvent } from "./store"

export const METRICS_PATH = "/api/v3/metrics"
export const MAX_BATCH = 100
export const DATA_ERROR_STATUSES = [400, 403, 409, 413, 422]

export interface UploadResult {
  sent: number
  accepted: number
  duplicate: number
  rejected: number
  held: number
  retryLater: boolean
  needsLogin: boolean
}

interface OutboxRow {
  event_id: string
  payload_json: string
}

interface EventResult {
  event_id: string
  status: string
}

function responseResults(body: unknown): EventResult[] {
  const results = (body as { data?: { results?: unknown } } | null)?.data?.results
  if (!Array.isArray(results) || !results.every((item: unknown) =>
    typeof item === "object" && item !== null && "event_id" in item && typeof item.event_id === "string"
    && "status" in item && typeof item.status === "string")) {
    throw new Error("Malformed metrics response")
  }
  return results as EventResult[]
}

export async function uploadOnce(
  db: Db,
  http: Pick<BackendHttpClient, "postSerialized">,
  signal?: AbortSignal,
): Promise<UploadResult> {
  const result: UploadResult = { sent: 0, accepted: 0, duplicate: 0, rejected: 0, held: 0, retryLater: false, needsLogin: false }
  db.transaction(() => {
    const missing = db.prepare("SELECT event_id, payload_json FROM metric_outbox WHERE status = 'pending' AND json_extract(payload_json, '$.department_unit_id') IS NULL").all() as OutboxRow[]
    const update = db.prepare("UPDATE metric_outbox SET payload_json = ? WHERE event_id = ?")
    for (const row of missing) {
      const event = JSON.parse(row.payload_json) as MetricEvent
      const departmentId = getDepartmentId(db, event.project_id)
      if (departmentId === null) {
        result.held++
      } else {
        update.run(JSON.stringify({ ...event, department_unit_id: departmentId }), row.event_id)
      }
    }
  }).immediate()

  const rows = db.prepare("SELECT event_id, payload_json FROM metric_outbox WHERE status = 'pending' AND json_extract(payload_json, '$.department_unit_id') IS NOT NULL ORDER BY created_at, rowid LIMIT ?").all(MAX_BATCH) as OutboxRow[]
  if (rows.length === 0) return result
  result.sent = rows.length
  const unresolved = new Set(rows.map((row) => row.event_id))
  const attempt = db.prepare("UPDATE metric_outbox SET attempts = attempts + 1, last_error = ? WHERE event_id = ? AND status = 'pending'")
  const retry = (error: string) => {
    result.retryLater = true
    db.transaction(() => {
      for (const id of unresolved) attempt.run(error, id)
    }).immediate()
  }

  const send = async (events: OutboxRow[]): Promise<void> => {
    if (result.retryLater || result.needsLogin) return
    let response: Response
    let results: EventResult[] = []
    try {
      const timeout = AbortSignal.timeout(30_000)
      const requestSignal = AbortSignal.any(signal ? [signal, timeout] : [timeout])
      response = await http.postSerialized(METRICS_PATH, `[${events.map((row) => row.payload_json).join(",")}]`, {}, requestSignal)
      if (response.status === 200) results = responseResults(await response.json())
      else await response.body?.cancel()
    } catch (error) {
      if (error instanceof AuthenticationExpiredError || (error instanceof AuthServiceError && error.code === "unauthenticated")) {
        result.needsLogin = true
      } else {
        retry(String(error))
      }
      return
    }
    if (response.status === 401) {
      result.needsLogin = true
      return
    }
    if (DATA_ERROR_STATUSES.includes(response.status)) {
      if (events.length === 1) {
        const id = events[0]!.event_id
        db.prepare("UPDATE metric_outbox SET status = 'rejected', last_error = ? WHERE event_id = ?")
          .run(`HTTP ${response.status}`, id)
        unresolved.delete(id)
        result.rejected++
      } else {
        const middle = Math.floor(events.length / 2)
        await send(events.slice(0, middle))
        await send(events.slice(middle))
      }
      return
    }
    if (response.status !== 200) {
      retry(`HTTP ${response.status}`)
      return
    }

    const sentIds = new Set(events.map((row) => row.event_id))
    const remove = db.prepare("DELETE FROM metric_outbox WHERE event_id = ?")
    db.transaction(() => {
      for (const item of results) {
        if (!sentIds.has(item.event_id) || !unresolved.has(item.event_id)) continue
        if (item.status !== "accepted" && item.status !== "duplicate") continue
        remove.run(item.event_id)
        unresolved.delete(item.event_id)
        result[item.status]++
      }
    }).immediate()
    if (events.some((row) => unresolved.has(row.event_id))) retry("No result for this event")
  }

  await send(rows)
  return result
}

export function uploadDelayMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 900_000)
}
