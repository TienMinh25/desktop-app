import { isMetricEvent } from "../../../contracts/metric-events"
import type { MetricsService } from "./metrics-service"

// Metric events carry file contents, so they must never reach the renderer
export function routeHarnessMessage(
  message: unknown,
  metrics: Pick<MetricsService, "onHarnessEvent"> | null,
  broadcast: (message: unknown) => void,
): void {
  if (isMetricEvent(message)) {
    metrics?.onHarnessEvent(message)
    return
  }
  broadcast(message)
}

// A prompt held back for repo registration must still be valid when it is released
export function heldSubmitOutcome(
  before: { metrics: unknown; harnessExits: number },
  now: { metrics: unknown; harnessExits: number; paused: boolean; assigned: boolean },
): "send" | "silent" | "signing" | "no-access" {
  // The renderer already dropped the prompt on an account change or a harness exit
  if (now.metrics !== before.metrics || now.harnessExits !== before.harnessExits) return "silent"
  if (now.paused) return "signing"
  return now.assigned ? "send" : "no-access"
}
