import { expect, test } from "bun:test"
import { heldSubmitOutcome, routeHarnessMessage } from "../../../src/desktop/main/metrics/route-message"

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

test("a held prompt is released only if nothing changed while it waited", () => {
  const service = {}
  const before = { metrics: service, harnessExits: 0 }
  const now = { metrics: service, harnessExits: 0, paused: false, assigned: true }
  expect(heldSubmitOutcome(before, now)).toBe("send")
  expect(heldSubmitOutcome(before, { ...now, metrics: {} })).toBe("silent")
  expect(heldSubmitOutcome(before, { ...now, harnessExits: 1 })).toBe("silent")
  expect(heldSubmitOutcome(before, { ...now, paused: true })).toBe("signing")
  expect(heldSubmitOutcome(before, { ...now, assigned: false })).toBe("no-access")
})
