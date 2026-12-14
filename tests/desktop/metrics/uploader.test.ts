import { Database } from "bun:sqlite"
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { Response } from "undici"
import { configureConnection, migrate, type Db } from "../../../src/infrastructure/db/sqlite"
import { AuthenticationExpiredError, BackendHttpClient } from "../../../src/infrastructure/http/backend-http-client"
import { AuthServiceError } from "../../../src/desktop/main/auth-service"
import { enqueue, type MetricEvent } from "../../../src/desktop/main/metrics/store"
import { DATA_ERROR_STATUSES, MAX_BATCH, METRICS_PATH, uploadDelayMs, uploadOnce } from "../../../src/desktop/main/metrics/uploader"

const databases: Db[] = []
afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  mock.restore()
})

function memoryDb(count = 0): Db {
  const db = new Database(":memory:") as unknown as Db
  databases.push(db)
  configureConnection(db)
  migrate(db)
  db.exec("INSERT INTO projects (id, key, name, fetched_at, department_id) VALUES (42, 'P42', 'Known', 0, 7), (43, 'P43', 'Unknown', 0, NULL)")
  for (let i = 1; i <= count; i++) enqueue(db, event(`e${i}`), i)
  return db
}

function event(id = "e1", projectId = 42): MetricEvent {
  return { event_id: id, kind: "prompt", project_id: projectId, model_name: "m", count: 1, occurred_at: "2026-12-12T02:59:00.000Z", detail_json: null }
}

function rows(db: Db) {
  return db.prepare("SELECT event_id, payload_json, status, attempts, last_error FROM metric_outbox ORDER BY created_at, rowid").all() as Array<{
    event_id: string
    payload_json: string
    status: string
    attempts: number
    last_error: string | null
  }>
}

function success(results: Array<{ event_id: string; status: string }>): Response {
  return new Response(JSON.stringify({ data: { results }, metadata: { code: "0000" } }))
}

function httpReturning(response: Response) {
  return { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () => response) }
}

function acceptingHttp() {
  return { postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, body) =>
    success((JSON.parse(body) as MetricEvent[]).map(({ event_id }) => ({ event_id, status: "accepted" })))) }
}

test("accepted and duplicate events leave the outbox", async () => {
  const db = memoryDb(2)
  const http = httpReturning(success([{ event_id: "e1", status: "accepted" }, { event_id: "e2", status: "duplicate" }]))
  expect(await uploadOnce(db, http)).toEqual({ sent: 2, accepted: 1, duplicate: 1, rejected: 0, held: 0, retryLater: false, needsLogin: false })
  expect(rows(db)).toEqual([])
})

test("an empty outbox does not call the backend", async () => {
  const http = acceptingHttp()
  expect(await uploadOnce(memoryDb(), http)).toMatchObject({ sent: 0, retryLater: false })
  expect(http.postSerialized).not.toHaveBeenCalled()
})

test("the real HTTP client lets the metrics route through", async () => {
  const urls: string[] = []
  const tokens = { getAccessToken: async () => "t", refreshAccessToken: async () => "t", expireSession: async () => {} }
  const http = new BackendHttpClient("https://company.test", tokens, undefined, async (input, init) => {
    urls.push(String(input))
    const events = JSON.parse(String(init?.body)) as MetricEvent[]
    return new Response(JSON.stringify({ data: { results: events.map((e) => ({ event_id: e.event_id, status: "accepted" })) }, metadata: { code: "0000" } }), { status: 200 })
  })
  expect(await uploadOnce(memoryDb(1), http)).toMatchObject({ sent: 1, accepted: 1 })
  expect(urls).toEqual(["https://company.test/api/v3/metrics"])
}, 30_000)

test("the body is a bare JSON array of at most 100 events in created order", async () => {
  const db = memoryDb(120)
  db.prepare("UPDATE metric_outbox SET created_at = -1 WHERE event_id = ?").run("e120")
  const http = acceptingHttp()
  expect(MAX_BATCH).toBe(100)
  expect(METRICS_PATH).toBe("/api/v3/metrics")
  expect(await uploadOnce(db, http)).toMatchObject({ sent: 100, accepted: 100 })
  const call = http.postSerialized.mock.calls[0]!
  expect(call[0]).toBe(METRICS_PATH)
  const body = JSON.parse(call[1]) as MetricEvent[]
  expect(Array.isArray(body)).toBe(true)
  expect(body.map((item) => item.event_id)).toEqual(["e120", ...Array.from({ length: 99 }, (_, i) => `e${i + 1}`)])
  expect(body.every((item) => !("schema_version" in item))).toBe(true)
  expect(rows(db)).toHaveLength(20)
})

test("an event missing from a 200 response stays pending", async () => {
  const db = memoryDb(2)
  expect(await uploadOnce(db, httpReturning(success([{ event_id: "e1", status: "accepted" }])))).toMatchObject({ accepted: 1, retryLater: true })
  expect(rows(db)).toEqual([expect.objectContaining({ event_id: "e2", status: "pending", attempts: 1 })])
})

test("duplicate and foreign response IDs cannot delete unsent events or inflate counts", async () => {
  const db = memoryDb(101)
  const result = await uploadOnce(db, httpReturning(success([
    { event_id: "e1", status: "accepted" }, { event_id: "e1", status: "duplicate" },
    { event_id: "e101", status: "accepted" }, { event_id: "e2", status: "rejected" },
  ])))
  expect(result).toMatchObject({ accepted: 1, duplicate: 0, rejected: 0, retryLater: true })
  expect(rows(db).find((row) => row.event_id === "e101")).toMatchObject({ attempts: 0 })
  expect(rows(db).find((row) => row.event_id === "e2")).toMatchObject({ status: "pending", attempts: 1 })
})

test.each([404, 429, 500, 503, 201])("HTTP %i keeps every event pending and adds an attempt", async (status) => {
  const db = memoryDb(2)
  expect(await uploadOnce(db, httpReturning(new Response("", { status })))).toMatchObject({ retryLater: true, needsLogin: false })
  expect(rows(db).map(({ status, attempts }) => ({ status, attempts }))).toEqual([{ status: "pending", attempts: 1 }, { status: "pending", attempts: 1 }])
})

test.each(["broken", "{}", '{"data":{"results":null}}', '{"data":{"results":[null]}}'])("malformed response %s keeps events pending", async (body) => {
  const db = memoryDb(2)
  expect(await uploadOnce(db, httpReturning(new Response(body)))).toMatchObject({ retryLater: true })
  expect(rows(db).every((row) => row.status === "pending" && row.attempts === 1)).toBe(true)
})

test("a network error keeps events pending and adds an attempt", async () => {
  const db = memoryDb(2)
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () => { throw new Error("offline") }) }
  expect(await uploadOnce(db, http)).toMatchObject({ retryLater: true })
  expect(rows(db).every((row) => row.attempts === 1 && row.last_error?.includes("offline"))).toBe(true)
})

test.each([new AuthenticationExpiredError(), new AuthServiceError("signed out", null, "unauthenticated")])("%s sets needsLogin and keeps events", async (error) => {
  const db = memoryDb(2)
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () => { throw error }) }
  expect(await uploadOnce(db, http)).toMatchObject({ needsLogin: true, retryLater: false })
  expect(rows(db).every((row) => row.status === "pending" && row.attempts === 0)).toBe(true)
})

test("401 sets needsLogin and keeps events without an attempt", async () => {
  const db = memoryDb(2)
  expect(await uploadOnce(db, httpReturning(new Response("", { status: 401 })))).toMatchObject({ needsLogin: true, retryLater: false })
  expect(rows(db).every((row) => row.status === "pending" && row.attempts === 0)).toBe(true)
})

test("other AuthServiceError codes retry later", async () => {
  const db = memoryDb(1)
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () => { throw new AuthServiceError("unavailable", 503) }) }
  expect(await uploadOnce(db, http)).toMatchObject({ needsLogin: false, retryLater: true })
  expect(rows(db)[0]?.attempts).toBe(1)
})

test("an event without department_unit_id gets it from projects and the payload is saved", async () => {
  const db = memoryDb()
  enqueue(db, event("e1", 43), 1)
  db.exec("UPDATE projects SET department_id = 9 WHERE id = 43")
  const http = httpReturning(new Response("", { status: 503 }))
  await uploadOnce(db, http)
  expect(JSON.parse(rows(db)[0]!.payload_json).department_unit_id).toBe(9)
  expect(http.postSerialized.mock.calls[0]![1]).toBe(`[${rows(db)[0]!.payload_json}]`)
  db.exec("UPDATE projects SET department_id = 11 WHERE id = 43")
  const retry = acceptingHttp()
  await uploadOnce(db, retry)
  expect(retry.postSerialized.mock.calls[0]![1]).toBe(http.postSerialized.mock.calls[0]![1])
})

test("more than 100 held events do not block a valid event behind them", async () => {
  const db = memoryDb()
  for (let i = 0; i < 120; i++) enqueue(db, event(`held${i}`, 43), i)
  enqueue(db, event("valid"), 121)
  expect(await uploadOnce(db, acceptingHttp())).toMatchObject({ held: 120, sent: 1, accepted: 1 })
  expect(rows(db).every((row) => row.attempts === 0 && row.status === "pending")).toBe(true)
})

test("an event whose project has no department yet is held and not sent", async () => {
  const db = memoryDb()
  enqueue(db, event("held", 43))
  const http = acceptingHttp()
  expect(await uploadOnce(db, http)).toMatchObject({ held: 1, sent: 0, retryLater: false })
  expect(http.postSerialized).not.toHaveBeenCalled()
  expect(rows(db)[0]).toMatchObject({ attempts: 0, status: "pending" })
})

test("a retry sends the stored payload_json unchanged", async () => {
  const db = memoryDb(1)
  const stored = ' { "department_unit_id": 7, "event_id": "e1", "project_id": 42, "count": 1 } '
  db.prepare("UPDATE metric_outbox SET payload_json = ?").run(stored)
  const failed = httpReturning(new Response("", { status: 429 }))
  await uploadOnce(db, failed)
  const retry = acceptingHttp()
  await uploadOnce(db, retry)
  expect(failed.postSerialized.mock.calls[0]![1]).toBe(`[${stored}]`)
  expect(retry.postSerialized.mock.calls[0]![1]).toBe(`[${stored}]`)
})

test("aborting the signal cancels a request in flight and keeps events pending", async () => {
  const db = memoryDb(2)
  const controller = new AbortController()
  let requestSignal: AbortSignal | undefined
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, _body, _headers, signal) => {
    requestSignal = signal
    return await new Promise<Response>((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason), { once: true })
    })
  }) }
  const result = uploadOnce(db, http, controller.signal)
  controller.abort()
  expect(await result).toMatchObject({ retryLater: true })
  expect(requestSignal?.aborted).toBe(true)
  expect(rows(db).every((row) => row.status === "pending" && row.attempts === 1)).toBe(true)
})

test("each request combines the caller signal with a 30 second timeout", async () => {
  const timeout = new AbortController()
  const timeoutSpy = spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal)
  const anySpy = spyOn(AbortSignal, "any")
  const caller = new AbortController()
  const http = acceptingHttp()
  await uploadOnce(memoryDb(1), http, caller.signal)
  expect(timeoutSpy).toHaveBeenCalledWith(30_000)
  expect(anySpy).toHaveBeenCalledWith([caller.signal, timeout.signal])
  expect(http.postSerialized.mock.calls[0]![3]).toBeInstanceOf(AbortSignal)
})

test("uploadDelayMs backs off 30s, 1m, 2m and caps at 15m", () => {
  expect([1, 2, 3, 10].map(uploadDelayMs)).toEqual([30_000, 60_000, 120_000, 900_000])
})

function httpRejecting(badIds: string[], status = 403) {
  return { postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, body) => {
    const events = JSON.parse(body) as MetricEvent[]
    return events.some((event) => badIds.includes(event.event_id))
      ? new Response("", { status })
      : success(events.map(({ event_id }) => ({ event_id, status: "accepted" })))
  }) }
}

test("a 403 on a batch of 4 with one bad event accepts 3 and rejects the bad one", async () => {
  const db = memoryDb(4)
  expect(await uploadOnce(db, httpRejecting(["e3"]))).toMatchObject({ sent: 4, accepted: 3, rejected: 1, retryLater: false, needsLogin: false })
  expect(rows(db)).toEqual([expect.objectContaining({ event_id: "e3", status: "rejected", attempts: 0, last_error: "HTTP 403" })])
})

test.each(["e1", "e50", "e100"])("a bad event %s in a batch of 100 is isolated in at most 15 requests", async (badId) => {
  const db = memoryDb(100)
  const http = httpRejecting([badId])
  expect(await uploadOnce(db, http)).toMatchObject({ sent: 100, accepted: 99, rejected: 1, retryLater: false })
  expect(http.postSerialized.mock.calls.length).toBeLessThanOrEqual(15)
  expect(rows(db)).toEqual([expect.objectContaining({ event_id: badId, status: "rejected" })])
})

test.each([400, 403, 409, 413, 422])("a single event answered %i is rejected with last_error and not sent again", async (status) => {
  expect(DATA_ERROR_STATUSES).toEqual([400, 403, 409, 413, 422])
  const db = memoryDb(1)
  const http = httpRejecting(["e1"], status)
  expect(await uploadOnce(db, http)).toMatchObject({ rejected: 1, retryLater: false })
  expect(rows(db)[0]).toMatchObject({ status: "rejected", last_error: `HTTP ${status}`, attempts: 0 })
  expect(await uploadOnce(db, http)).toMatchObject({ sent: 0, rejected: 0 })
  expect(http.postSerialized).toHaveBeenCalledTimes(1)
})

test("a network error while splitting keeps the unsent half pending and drops the accepted half", async () => {
  const db = memoryDb(8)
  const requests: string[][] = []
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, body) => {
    const events = JSON.parse(body) as MetricEvent[]
    requests.push(events.map((event) => event.event_id))
    if (requests.length <= 2) return new Response("", { status: 403 })
    if (requests.length === 3) return success(events.map(({ event_id }) => ({ event_id, status: "accepted" })))
    throw new Error("offline")
  }) }
  expect(await uploadOnce(db, http)).toMatchObject({ sent: 8, accepted: 2, rejected: 0, retryLater: true })
  expect(requests).toEqual([["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"], ["e1", "e2", "e3", "e4"], ["e1", "e2"], ["e3", "e4"]])
  expect(rows(db).map((row) => row.event_id)).toEqual(["e3", "e4", "e5", "e6", "e7", "e8"])
  expect(rows(db).every((row) => row.attempts === 1 && row.status === "pending")).toBe(true)
})

test.each([401, new AuthenticationExpiredError(), new AuthServiceError("signed out", null, "unauthenticated")])("authentication failure %s during splitting stops remaining requests", async (failure) => {
  const db = memoryDb(8)
  let calls = 0
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, body) => {
    calls++
    if (calls <= 2) return new Response("", { status: 403 })
    if (calls === 3) return success((JSON.parse(body) as MetricEvent[]).map(({ event_id }) => ({ event_id, status: "accepted" })))
    if (typeof failure === "number") return new Response("", { status: failure })
    throw failure
  }) }
  expect(await uploadOnce(db, http)).toMatchObject({ accepted: 2, needsLogin: true, retryLater: false })
  expect(calls).toBe(4)
  expect(rows(db).map((row) => row.event_id)).toEqual(["e3", "e4", "e5", "e6", "e7", "e8"])
  expect(rows(db).every((row) => row.attempts === 0 && row.status === "pending")).toBe(true)
})

test("a temporary HTTP error during splitting preserves rejected rows and retries every unresolved row once", async () => {
  const db = memoryDb(4)
  let calls = 0
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () => {
    calls++
    return new Response("", { status: calls <= 3 ? 422 : 503 })
  }) }
  expect(await uploadOnce(db, http)).toMatchObject({ rejected: 1, retryLater: true })
  expect(calls).toBe(4)
  expect(rows(db)[0]).toMatchObject({ event_id: "e1", status: "rejected", attempts: 0, last_error: "HTTP 422" })
  expect(rows(db).slice(1).every((row) => row.status === "pending" && row.attempts === 1)).toBe(true)
})

test("a missing metric.write permission keeps every event for later", async () => {
  const db = memoryDb(3)
  const http = { postSerialized: mock<BackendHttpClient["postSerialized"]>(async () =>
    new Response(JSON.stringify({ metadata: { code: "1003" }, error: "permission denied" }), { status: 403 })) }
  expect(await uploadOnce(db, http)).toMatchObject({ rejected: 0, retryLater: true })
  expect(http.postSerialized).toHaveBeenCalledTimes(1)
  expect(rows(db).map((row) => row.status)).toEqual(["pending", "pending", "pending"])
})

test("a 200 response with another metadata code deletes nothing", async () => {
  const db = memoryDb(1)
  const body = { data: { results: [{ event_id: "e1", status: "accepted" }] }, metadata: { code: "9000" } }
  expect(await uploadOnce(db, httpReturning(new Response(JSON.stringify(body))))).toMatchObject({ accepted: 0, retryLater: true })
  expect(rows(db)).toHaveLength(1)
})
