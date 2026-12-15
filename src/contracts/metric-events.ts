import { z } from "zod"
import { createApiSuccessEnvelopeSchema } from "./api-response"

export const METRIC_EVENT_TYPES = {
  TURN_STARTED: "metric.turn_started",
  FILE_WRITTEN: "metric.file_written",
  TURN_FINISHED: "metric.turn_finished",
} as const

export interface TurnStartedMetric {
  type: "metric.turn_started"
  requestId: string
  sessionId: string
  projectId: number
  modelName: string
  occurredAt: string
}

export interface FileWrittenMetric {
  type: "metric.file_written"
  requestId: string
  callId: string
  projectId: number
  modelName: string
  filePath: string
  sourcePath?: string
  before?: string
  after?: string
  tooLarge?: boolean
  occurredAt: string
}

export interface TurnFinishedMetric {
  type: "metric.turn_finished"
  requestId: string
  projectId: number
  modelName: string
  status: "completed" | "failed" | "stopped"
  finalAnswer: string
  occurredAt: string
}

export type HarnessMetricEvent = TurnStartedMetric | FileWrittenMetric | TurnFinishedMetric

export function isMetricEvent(value: unknown): value is HarnessMetricEvent {
  return typeof value === "object" && value !== null && "type" in value
    && (value.type === METRIC_EVENT_TYPES.TURN_STARTED
      || value.type === METRIC_EVENT_TYPES.FILE_WRITTEN
      || value.type === METRIC_EVENT_TYPES.TURN_FINISHED)
}

export const METRIC_FILE_MAX_BYTES = 1_048_576

// POST /api/v3/metrics
export const MetricsResponseSchema = createApiSuccessEnvelopeSchema(
  z.object({ results: z.array(z.object({ event_id: z.string(), status: z.string() })) }),
)
