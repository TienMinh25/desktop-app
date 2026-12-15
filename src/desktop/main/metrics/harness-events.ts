import { randomUUID } from "node:crypto"
import { realpathSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import {
  METRIC_EVENT_TYPES,
  type FileWrittenMetric,
  type HarnessMetricEvent,
  type TurnFinishedMetric,
  type TurnStartedMetric,
} from "../../../contracts/metric-events"
import type { Db } from "../../../infrastructure/db/sqlite"
import { countAnswerLines, hashLine, normalizeFilePath, splitLines, stableId } from "./lines"
import { matchLinesDetailed } from "./match-lines"
import { enqueue } from "./store"

export interface AiLine {
  line: number
  id: string
  model_name: string
  project_id?: number
}

function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    // A moved source no longer exists so resolve its parent directory
    try {
      return join(realpathSync(dirname(path)), basename(path))
    } catch {
      return path
    }
  }
}

function resolvePath(path: string): string {
  return normalizeFilePath(realPath(path))
}

// Process one metric event synchronously and persist evidence and outbox rows
export function handleHarnessEvent(db: Db, event: HarnessMetricEvent, now = Date.now()): void {
  if (event.type === METRIC_EVENT_TYPES.TURN_STARTED) return onTurnStarted(db, event, now)
  if (event.type === METRIC_EVENT_TYPES.FILE_WRITTEN) return onFileWritten(db, event, now)
  return onTurnFinished(db, event, now)
}

function onTurnStarted(db: Db, event: TurnStartedMetric, now: number): void {
  enqueue(db, {
    event_id: stableId("prompt", event.requestId),
    kind: "prompt",
    project_id: event.projectId,
    model_name: event.modelName,
    count: 1,
    occurred_at: event.occurredAt,
    detail_json: null,
  }, now)
}

function onTurnFinished(db: Db, event: TurnFinishedMetric, now: number): void {
  if (event.status !== "completed") return
  const count = countAnswerLines(event.finalAnswer)
  if (count === 0) return
  enqueue(db, {
    event_id: stableId("content_generated", event.requestId),
    kind: "content_generated",
    project_id: event.projectId,
    model_name: event.modelName,
    count,
    occurred_at: event.occurredAt,
    detail_json: null,
  }, now)
}

function onFileWritten(db: Db, event: FileWrittenMetric, now: number): void {
  if (event.tooLarge || event.after === undefined) return
  // Key evidence by normalized real path so it matches scanner lookups
  const filePath = resolvePath(event.filePath)
  const lookupPath = event.sourcePath ? resolvePath(event.sourcePath) : filePath
  const beforeHashes = splitLines(event.before ?? "").map(hashLine)
  const afterHashes = splitLines(event.after).map(hashLine)

  // Carry over AI lines that survived in before from the latest evidence
  const previous = db
    .prepare("SELECT project_id, line_hashes, ai_lines FROM ai_edits WHERE file_path = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get(lookupPath) as { project_id: number; line_hashes: string; ai_lines: string } | undefined
  const aiBefore = new Map<number, AiLine>()
  if (previous) {
    const prevMatch = matchLinesDetailed(JSON.parse(previous.line_hashes) as string[], beforeHashes)
    if (!prevMatch.exact) return
    const prevAi = new Map((JSON.parse(previous.ai_lines) as AiLine[]).map((l) => [l.line, l]))
    for (const [i, j] of prevMatch.pairs) {
      const line = prevAi.get(i)
      if (line) aiBefore.set(j, { ...line, project_id: line.project_id ?? previous.project_id })
    }
  }

  const diffMatch = matchLinesDetailed(beforeHashes, afterHashes)
  if (!diffMatch.exact) return
  const keptFrom = new Map<number, number>()
  for (const [i, j] of diffMatch.pairs) keptFrom.set(j, i)

  const aiLines: AiLine[] = []
  const carriedIds: string[] = []
  let generated = 0
  for (let j = 0; j < afterHashes.length; j++) {
    const i = keptFrom.get(j)
    if (i === undefined) {
      generated++
      aiLines.push({ line: j, id: randomUUID(), model_name: event.modelName, project_id: event.projectId })
    } else {
      const old = aiBefore.get(i)
      if (old) {
        aiLines.push({ ...old, line: j })
        carriedIds.push(old.id)
      }
    }
  }

  db.transaction(() => {
    const inserted = db
      .prepare(`INSERT OR IGNORE INTO ai_edits
        (id, project_id, request_id, call_id, model_name, file_path, line_hashes, ai_lines, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        randomUUID(),
        event.projectId,
        event.requestId,
        event.callId,
        event.modelName,
        filePath,
        JSON.stringify(afterHashes),
        JSON.stringify(aiLines),
        now,
      )
    if (inserted.changes === 0) return
    if (carriedIds.length > 0) {
      const refresh = db.prepare("UPDATE counted_lines SET counted_at = ? WHERE line_id = ?")
      for (const id of carriedIds) refresh.run(now, id)
    }
    if (generated === 0) return
    enqueue(db, {
      event_id: stableId("code_generated", event.requestId, event.callId, filePath),
      kind: "code_generated",
      project_id: event.projectId,
      model_name: event.modelName,
      count: generated,
      occurred_at: event.occurredAt,
      detail_json: null,
    }, now)
  }).immediate()
}
