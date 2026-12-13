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
