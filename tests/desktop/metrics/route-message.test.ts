import { expect, test } from "bun:test"
import { routeHarnessMessage } from "../../../src/desktop/main/metrics/route-message"

const fileWritten = { type: "metric.file_written", requestId: "r", callId: "c", projectId: 1, modelName: "m", filePath: "/a", after: "x", occurredAt: "2026-12-12T00:00:00.000Z" }

test("a metric event goes to metrics and never to broadcast", () => {
  const seen: unknown[] = []
  const broadcast: unknown[] = []
  routeHarnessMessage(fileWritten, { onHarnessEvent: (e) => seen.push(e) }, (m) => broadcast.push(m))
  expect(seen).toEqual([fileWritten])
  expect(broadcast).toEqual([])
})

test("a metric event is dropped, not broadcast, when metrics is null", () => {
  const broadcast: unknown[] = []
  routeHarnessMessage(fileWritten, null, (m) => broadcast.push(m))
  expect(broadcast).toEqual([])
})

test("a normal event still reaches broadcast and not metrics", () => {
  const seen: unknown[] = []
  const broadcast: unknown[] = []
  const event = { type: "chat.completed", requestId: "r", sessionId: "s" }
  routeHarnessMessage(event, { onHarnessEvent: (e) => seen.push(e) }, (m) => broadcast.push(m))
  expect(broadcast).toEqual([event])
  expect(seen).toEqual([])
})
