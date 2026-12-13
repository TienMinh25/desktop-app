import { expect, it } from "bun:test"
import { isMetricEvent, METRIC_EVENT_TYPES, METRIC_FILE_MAX_BYTES } from "../../../src/contracts/metric-events"

it("recognizes only metric discriminants on objects", () => {
  expect(METRIC_EVENT_TYPES).toEqual({
    TURN_STARTED: "metric.turn_started",
    FILE_WRITTEN: "metric.file_written",
    TURN_FINISHED: "metric.turn_finished",
  })
  for (const type of Object.values(METRIC_EVENT_TYPES)) {
    expect(isMetricEvent({ type })).toBe(true)
  }
  for (const value of [null, undefined, false, 42, "metric.turn_started", {}, [], { type: 1 }, { type: "chat.started" }, { type: "metric.unknown" }]) {
    expect(isMetricEvent(value)).toBe(false)
  }
  expect(METRIC_FILE_MAX_BYTES).toBe(1_048_576)
})
