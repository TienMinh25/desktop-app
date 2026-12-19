import { Database } from "bun:sqlite"
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { Response } from "undici"
import { METRIC_EVENT_TYPES, type TurnStartedMetric } from "../../../src/contracts/metric-events"
import { MetricsService, scanDelayMs } from "../../../src/desktop/main/metrics/metrics-service"
import { registerRepo, scanRepo } from "../../../src/desktop/main/metrics/remote-scanner"
import { enqueue, type MetricEvent } from "../../../src/desktop/main/metrics/store"
import { uploadDelayMs, type UploadResult } from "../../../src/desktop/main/metrics/uploader"
import { configureConnection, migrate, type Db } from "../../../src/infrastructure/db/sqlite"
import type { BackendHttpClient } from "../../../src/infrastructure/http/backend-http-client"
import { createGitFixture } from "./git-fixture"

const DAY_MS = 86_400_000
const FIVE_MINUTES_MS = 300_000
const DEBOUNCE_MS = 5_000

const databases: Db[] = []
afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  mock.restore()
})

function memoryDb(): Db {
  const db = new Database(":memory:") as unknown as Db
  databases.push(db)
  configureConnection(db)
  migrate(db)
  db.exec("INSERT INTO projects (id, key, name, fetched_at, department_id) VALUES (42, 'P42', 'Alpha', 0, 7)")
  return db
}

function turnStarted(requestId = "r1", projectId = 42): TurnStartedMetric {
  return {
    type: METRIC_EVENT_TYPES.TURN_STARTED,
    requestId,
    sessionId: "s1",
    projectId,
    modelName: "deepseek-v3",
    occurredAt: "2026-12-12T03:00:00.000Z",
  }
}

function acceptingHttp() {
  return {
    postSerialized: mock<BackendHttpClient["postSerialized"]>(async (_path, body) => {
      const results = (JSON.parse(body) as MetricEvent[]).map(({ event_id }) => ({ event_id, status: "accepted" }))
      return new Response(JSON.stringify({ data: { results }, metadata: { code: "0000" } }))
    }),
  }
}

function emptyResult(overrides: Partial<UploadResult> = {}): UploadResult {
  return {
    sent: 0,
    accepted: 0,
    duplicate: 0,
    rejected: 0,
    held: 0,
    retryLater: false,
    needsLogin: false,
    ...overrides,
  }
}

interface FakeTimerEntry {
  fn: () => void
  ms: number
  cancelled: boolean
  fired: boolean
}

function createFakeTimers() {
  const entries: FakeTimerEntry[] = []
  const setTimer = (fn: () => void, ms: number) => {
    const entry: FakeTimerEntry = { fn, ms, cancelled: false, fired: false }
    entries.push(entry)
    return {
      cancel() {
        entry.cancelled = true
      },
    }
  }
  const active = () => entries.filter((entry) => !entry.cancelled && !entry.fired)
  const fire = (entry: FakeTimerEntry) => {
    if (entry.cancelled || entry.fired) return
    entry.fired = true
    entry.fn()
  }
  const fireByMs = (ms: number) => {
    const entry = active().find((item) => item.ms === ms)
    if (!entry) throw new Error(`No active timer for ${ms}ms`)
    fire(entry)
  }
  return { entries, setTimer, active, fire, fireByMs }
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function outboxCount(db: Db): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM metric_outbox").get() as { n: number }).n
}

test("onHarnessEvent writes immediately and batches upload after 5 seconds", async () => {
  const db = memoryDb()
  const http = acceptingHttp()
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http, setTimer: timers.setTimer, now: () => 1_000 })

  service.start()
  expect(timers.active().map((t) => t.ms)).toEqual([FIVE_MINUTES_MS, DAY_MS])

  service.onHarnessEvent(turnStarted("r1"))
  service.onHarnessEvent(turnStarted("r2"))
  expect(outboxCount(db)).toBe(2)
  expect(http.postSerialized).not.toHaveBeenCalled()
  // Replaces the 5-minute upload timer with one 5-second debounce timer
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, DEBOUNCE_MS])

  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()

  expect(http.postSerialized).toHaveBeenCalledTimes(1)
  expect(outboxCount(db)).toBe(0)
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, FIVE_MINUTES_MS])
})

test("onHarnessEvent swallows handler errors without scheduling upload", () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer })

  db.close()
  expect(() => service.onHarnessEvent(turnStarted("r1"))).not.toThrow()
  expect(timers.active()).toEqual([])
})

test("onHarnessEvent after stop is ignored", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer })

  await service.stop()
  service.onHarnessEvent(turnStarted("r1"))
  expect(outboxCount(db)).toBe(0)
  expect(timers.entries).toEqual([])
})

test("start schedules daily purgeExpired and keeps pending outbox rows", () => {
  const db = memoryDb()
  let now = 16 * DAY_MS
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, now: () => now })

  db.prepare(`INSERT INTO ai_edits (id, project_id, request_id, call_id, model_name, file_path, line_hashes, ai_lines, created_at)
    VALUES ('a1', 42, 'r1', 'c1', 'm', '/a.ts', '[]', '[]', 0)`).run()
  db.prepare("INSERT INTO counted_lines (line_id, counted_at) VALUES ('l1', 0)").run()
  enqueue(db, { event_id: "pending-1", kind: "prompt", project_id: 42, model_name: "m", count: 1, occurred_at: "2026-12-12T00:00:00.000Z", detail_json: null }, 0)
  db.prepare("INSERT INTO metric_outbox (event_id, payload_json, status, created_at) VALUES ('rejected-1', '{}', 'rejected', 0)").run()

  service.start()
  service.start()
  expect(timers.active().map((t) => t.ms)).toEqual([DEBOUNCE_MS, DAY_MS])

  timers.fireByMs(DAY_MS)
  expect((db.prepare("SELECT COUNT(*) AS n FROM ai_edits").get() as { n: number }).n).toBe(0)
  expect((db.prepare("SELECT COUNT(*) AS n FROM counted_lines").get() as { n: number }).n).toBe(0)
  expect(db.prepare("SELECT event_id FROM metric_outbox").all()).toEqual([{ event_id: "pending-1" }])
  expect(timers.active().map((t) => t.ms)).toEqual([DEBOUNCE_MS, DAY_MS])

  now += DAY_MS
  expect(timers.active().filter((t) => t.ms === DAY_MS)).toHaveLength(1)
})

test("retryable upload failure backs off with uploadDelayMs and resets after success", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  let failRemaining = 6
  const upload = mock(async () => emptyResult({ retryLater: failRemaining-- > 0 }))
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.start()
  timers.fireByMs(FIVE_MINUTES_MS)
  await flushMicrotasks()

  const scheduledBackoffs: number[] = []
  for (let attempt = 1; attempt <= 6; attempt++) {
    const expected = uploadDelayMs(attempt)
    const activeUpload = timers.active().find((t) => t.ms !== DAY_MS)
    expect(activeUpload?.ms).toBe(expected)
    scheduledBackoffs.push(activeUpload!.ms)

    // New events during backoff must not replace the backoff delay with 5s
    if (attempt === 1) {
      service.onHarnessEvent(turnStarted("during-backoff"))
      expect(timers.active().find((t) => t.ms !== DAY_MS)?.ms).toBe(expected)
    }

    timers.fire(activeUpload!)
    await flushMicrotasks()
  }

  expect(scheduledBackoffs).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000])
  // The 7th call succeeded so periodic 5-minute scheduling resumes
  expect(timers.active().find((t) => t.ms !== DAY_MS)?.ms).toBe(FIVE_MINUTES_MS)

  // A later failure starts back at attempt 1
  failRemaining = 1
  timers.fireByMs(FIVE_MINUTES_MS)
  await flushMicrotasks()
  expect(timers.active().find((t) => t.ms !== DAY_MS)?.ms).toBe(30_000)
})

test("unexpected upload rejection backs off safely", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const upload = mock(async () => {
    throw new Error("boom")
  })
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()

  expect(timers.active().map((t) => t.ms)).toEqual([30_000])
})

test("needsLogin pauses uploads until resumeAfterLogin", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  let needsLogin = true
  const upload = mock(async () => emptyResult({ needsLogin }))
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.start()
  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()

  expect(upload).toHaveBeenCalledTimes(1)
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS])

  // Events while logged out still persist locally without scheduling upload
  service.onHarnessEvent(turnStarted("r2"))
  expect(outboxCount(db)).toBe(2)
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS])

  needsLogin = false
  service.resumeAfterLogin()
  await flushMicrotasks()

  expect(upload).toHaveBeenCalledTimes(2)
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, FIVE_MINUTES_MS])
})

test("isCurrentAccount false skips upload and blocks resumeAfterLogin", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  let current = false
  const upload = mock(async () => emptyResult({ sent: 1, accepted: 1 }))
  const service = new MetricsService({
    db,
    http: acceptingHttp(),
    setTimer: timers.setTimer,
    upload,
    isCurrentAccount: () => current,
  })

  service.start()
  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()

  expect(upload).not.toHaveBeenCalled()

  service.resumeAfterLogin()
  await flushMicrotasks()
  expect(upload).not.toHaveBeenCalled()

  current = true
  service.resumeAfterLogin()
  await flushMicrotasks()
  expect(upload).toHaveBeenCalledTimes(1)
})

test("stop cancels timers, aborts and waits for running upload, and schedules nothing after", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const pending = deferred<UploadResult>()
  let receivedSignal: AbortSignal | undefined
  const upload = mock(async (_db: Db, _http: Pick<BackendHttpClient, "postSerialized">, signal?: AbortSignal) => {
    receivedSignal = signal
    return pending.promise
  })
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.start()
  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)

  expect(upload).toHaveBeenCalledTimes(1)
  expect(receivedSignal?.aborted).toBe(false)

  let stopped = false
  const stopPromise = service.stop().then(() => {
    stopped = true
  })

  expect(timers.active()).toEqual([])
  expect(receivedSignal?.aborted).toBe(true)
  await flushMicrotasks()
  expect(stopped).toBe(false)

  pending.resolve(emptyResult({ retryLater: true }))
  await stopPromise

  expect(stopped).toBe(true)
  expect(timers.active()).toEqual([])

  const countAfterStop = timers.entries.length
  service.start()
  service.resumeAfterLogin()
  service.onHarnessEvent(turnStarted("r2"))
  expect(timers.entries).toHaveLength(countAfterStop)
  expect(upload).toHaveBeenCalledTimes(1)
})

test("events arriving during a running upload schedule a 5-second follow-up", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const firstRun = deferred<UploadResult>()
  let calls = 0
  const upload = mock(async () => {
    calls++
    return calls === 1 ? firstRun.promise : emptyResult({ sent: 1, accepted: 1 })
  })
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.start()
  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)
  expect(calls).toBe(1)

  service.onHarnessEvent(turnStarted("r2"))
  expect(calls).toBe(1)

  firstRun.resolve(emptyResult({ sent: 1, accepted: 1 }))
  await flushMicrotasks()

  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, DEBOUNCE_MS])
  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()
  expect(calls).toBe(2)
})

test("resumeAfterLogin during a failing in-flight upload retries immediately", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const firstRun = deferred<UploadResult>()
  let calls = 0
  const upload = mock(async () => {
    calls++
    return calls === 1 ? firstRun.promise : emptyResult({ sent: 1, accepted: 1 })
  })
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })

  service.start()
  service.onHarnessEvent(turnStarted("r1"))
  timers.fireByMs(DEBOUNCE_MS)
  expect(calls).toBe(1)

  service.resumeAfterLogin()
  firstRun.resolve(emptyResult({ needsLogin: true }))
  await flushMicrotasks()

  expect(calls).toBe(2)
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, FIVE_MINUTES_MS])
})

test("watchWorkspace is a no-op when scan and register are not passed", () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer })

  expect(() => service.watchWorkspace("/tmp/repo")).not.toThrow()
  expect(timers.entries).toEqual([])
})

test("scanDelayMs is 7 minutes plus or minus 10 percent", () => {
  expect(scanDelayMs(0, 0)).toBe(378_000)
  expect(scanDelayMs(0, 1)).toBe(462_000)
})

test("scanDelayMs backs off 2, 4, 8 minutes and caps at 15", () => {
  expect([1, 2, 3, 6].map((n) => scanDelayMs(n, 0.5))).toEqual([120_000, 240_000, 480_000, 900_000])
})

function scanFixture(overrides: Partial<ConstructorParameters<typeof MetricsService>[0]> = {}) {
  const db = memoryDb()
  const timers = createFakeTimers()
  const register = mock(async (_db: Db, workspace: string) => workspace)
  const scan = mock(async (_db: Db, _root: string) => null)
  const service = new MetricsService({
    db, http: acceptingHttp(), setTimer: timers.setTimer, random: () => 0,
    now: () => 123, register, scan, ...overrides,
  })
  service.start()
  return { db, timers, register, scan, service }
}

test.each(["scan", "register"] as const)("FIX-Z #9 stop aborts running %s promptly", async (operation) => {
  let received: AbortSignal | undefined
  let finished = false
  const waitForAbort = (_db: Db, _root: string, _now?: number, signal?: AbortSignal) => {
    received = signal
    return new Promise<null>((resolve) => {
      signal?.addEventListener("abort", () => {
        finished = true
        resolve(null)
      }, { once: true })
    })
  }
  const { service } = scanFixture({ [operation]: waitForAbort })
  void service.watchWorkspace("/workspace")
  await flushMicrotasks()
  const stop = service.stop()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const outcome = await Promise.race([
      stop.then(() => "stopped"),
      new Promise<string>((resolve) => { timer = setTimeout(() => resolve("timed out"), 200) }),
    ])
    expect(outcome).toBe("stopped")
    expect(received?.aborted).toBe(true)
    expect(finished).toBe(true)
  } finally {
    clearTimeout(timer)
  }
})

test("watchWorkspace registers once before scanning the returned root", async () => {
  const pending = deferred<string | null>()
  const register = mock(() => pending.promise)
  const { service, db, scan, timers } = scanFixture({ register })
  service.watchWorkspace("/workspace")
  service.watchWorkspace("/workspace")
  expect(register).toHaveBeenCalledTimes(1)
  expect(scan).not.toHaveBeenCalled()
  pending.resolve("/root")
  await flushMicrotasks()
  expect(register).toHaveBeenCalledWith(db, "/workspace", 123, expect.any(AbortSignal))
  expect(scan).toHaveBeenCalledWith(db, "/root", 123, expect.any(AbortSignal))
  service.watchWorkspace("/workspace")
  await flushMicrotasks()
  expect(register).toHaveBeenCalledTimes(1)
  expect(scan).toHaveBeenCalledTimes(1)
  expect(timers.active().filter((t) => t.ms === 378_000)).toHaveLength(1)
  await service.stop()
})

test("never scans more than 2 repos at once or scans a shared root twice", async () => {
  const runs = [deferred<null>(), deferred<null>(), deferred<null>()]
  const roots: string[] = []
  const scan = mock((_db: Db, root: string) => {
    roots.push(root)
    return runs[roots.length - 1]!.promise
  })
  const register = mock(async (_db: Db, path: string) => path === "/alias" ? "/a" : path)
  const { service } = scanFixture({ scan, register })
  for (const path of ["/a", "/alias", "/b", "/c"]) service.watchWorkspace(path)
  await flushMicrotasks()
  expect(roots).toEqual(["/a", "/b"])
  runs[0]!.resolve(null)
  await flushMicrotasks()
  expect(roots).toEqual(["/a", "/b", "/c"])
  runs[1]!.resolve(null)
  runs[2]!.resolve(null)
  await service.stop()
})

test("scan failures back off and success resets jittered periodic scheduling", async () => {
  let fail = true
  const scan = mock(async () => {
    if (fail) throw new Error("offline")
    return null
  })
  const { service, timers } = scanFixture({ scan })
  service.watchWorkspace("/a")
  await flushMicrotasks()
  for (const ms of [120_000, 240_000, 480_000, 900_000, 900_000]) {
    expect(timers.active().filter((t) => t.ms === ms)).toHaveLength(1)
    timers.fireByMs(ms)
    await flushMicrotasks()
  }
  fail = false
  timers.fireByMs(900_000)
  await flushMicrotasks()
  expect(timers.active().filter((t) => t.ms === 378_000)).toHaveLength(1)
  fail = true
  timers.fireByMs(378_000)
  await flushMicrotasks()
  expect(timers.active().filter((t) => t.ms === 120_000)).toHaveLength(1)
  await service.stop()
})

test("watchWorkspace swallows register errors and ignores unusable workspaces", async () => {
  const register = mock(async (_db: Db, path: string) => {
    if (path === "/throws") throw new Error("no repo")
    return null
  })
  const { service, scan, timers } = scanFixture({ register })
  expect(() => service.watchWorkspace("/throws")).not.toThrow()
  service.watchWorkspace("/missing")
  await flushMicrotasks()
  expect(scan).not.toHaveBeenCalled()
  expect(timers.active().map((t) => t.ms)).toEqual([FIVE_MINUTES_MS, DAY_MS])
  await service.stop()
})

test("checks the account before initial, queued, and periodic scans", async () => {
  let current = true
  const pending = deferred<null>()
  const scan = mock(() => pending.promise)
  const { service, timers } = scanFixture({ scan, isCurrentAccount: () => current })
  for (const path of ["/a", "/b", "/c"]) service.watchWorkspace(path)
  await flushMicrotasks()
  expect(scan).toHaveBeenCalledTimes(2)
  current = false
  service.watchWorkspace("/d")
  pending.resolve(null)
  await flushMicrotasks()
  expect(scan).toHaveBeenCalledTimes(2)
  for (const timer of timers.active().filter((t) => t.ms === 378_000)) timers.fire(timer)
  await flushMicrotasks()
  expect(scan).toHaveBeenCalledTimes(2)
  current = true
  for (const timer of timers.active().filter((t) => t.ms === 378_000)) timers.fire(timer)
  await flushMicrotasks()
  expect(scan.mock.calls.length).toBeGreaterThan(2)
  await service.stop()
})

test("stop waits for a running scan and schedules nothing after", async () => {
  const pending = deferred<null>()
  const scan = mock(() => pending.promise)
  const { service, timers, register } = scanFixture({ scan })
  for (const path of ["/a", "/b", "/c"]) service.watchWorkspace(path)
  await flushMicrotasks()
  let stopped = false
  const stop = service.stop().then(() => { stopped = true })
  await flushMicrotasks()
  expect(stopped).toBe(false)
  expect(timers.active()).toEqual([])
  pending.resolve(null)
  await stop
  service.watchWorkspace("/d")
  expect(scan).toHaveBeenCalledTimes(2)
  expect(register).toHaveBeenCalledTimes(3)
  expect(timers.active()).toEqual([])
})

test("stop waits for registration and prevents its late scan", async () => {
  const pending = deferred<string | null>()
  const { service, scan, timers } = scanFixture({ register: () => pending.promise })
  service.watchWorkspace("/a")
  let stopped = false
  const stop = service.stop().then(() => { stopped = true })
  await flushMicrotasks()
  expect(stopped).toBe(false)
  pending.resolve("/a")
  await stop
  expect(scan).not.toHaveBeenCalled()
  expect(timers.active()).toEqual([])
})

test("successful scans debounce uploads and log rewritten refs without sending them", async () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {})
  const http = acceptingHttp()
  const event: MetricEvent = {
    event_id: "submitted-1", kind: "code_submitted", project_id: 42, model_name: null,
    count: 1, occurred_at: "2026-12-12T00:00:00.000Z", detail_json: null,
  }
  const scan = mock(async (db: Db) => {
    enqueue(db, event, 123)
    return { rewritten_refs: ["refs/heads/main"], commits: [], events: [event] }
  })
  const { service, timers, db } = scanFixture({ scan, http })
  service.watchWorkspace("/a")
  await flushMicrotasks()
  expect(warn).toHaveBeenCalledWith("[metrics] rewritten_refs", "/a", ["refs/heads/main"])
  expect(outboxCount(db)).toBe(1)
  expect(http.postSerialized).not.toHaveBeenCalled()
  timers.fireByMs(DEBOUNCE_MS)
  await flushMicrotasks()
  expect(http.postSerialized).toHaveBeenCalledTimes(1)
  expect(JSON.parse(http.postSerialized.mock.calls[0]![1])).toEqual([{ ...event, department_unit_id: 7 }])
  expect(outboxCount(db)).toBe(0)
  await service.stop()
})

test("FIX-X #1 pause blocks event, scan and stale timer uploads until resume", async () => {
  const upload = mock(async () => emptyResult())
  const { service, timers, db } = scanFixture({ upload })
  const staleTimer = timers.active().find((timer) => timer.ms === FIVE_MINUTES_MS)!
  await service.pause()
  service.onHarnessEvent(turnStarted("paused"))
  service.watchWorkspace("/paused")
  await flushMicrotasks()
  staleTimer.fn()
  for (const timer of timers.active()) timers.fire(timer)
  await flushMicrotasks()
  expect(upload).not.toHaveBeenCalled()
  expect(outboxCount(db)).toBe(1)
  expect(timers.active().every((timer) => timer.ms === DAY_MS || timer.ms === 378_000)).toBe(true)
  service.resumeAfterLogin()
  await flushMicrotasks()
  expect(upload).toHaveBeenCalledTimes(1)
  await service.stop()
})

test("FIX-X #1 pause aborts an upload and waits for its completion", async () => {
  const pending = deferred<UploadResult>()
  let signal: AbortSignal | undefined
  const upload = mock(async (_db: Db, _http: Pick<BackendHttpClient, "postSerialized">, received?: AbortSignal) => {
    signal = received
    return pending.promise
  })
  const { service, timers } = scanFixture({ upload })
  timers.fireByMs(FIVE_MINUTES_MS)
  service.onHarnessEvent(turnStarted("queued-before-pause"))
  service.resumeAfterLogin()
  let paused = false
  const pause = service.pause().then(() => { paused = true })
  expect(signal?.aborted).toBe(true)
  await flushMicrotasks()
  expect(paused).toBe(false)
  pending.resolve(emptyResult({ needsLogin: true }))
  await pause
  expect(paused).toBe(true)
  expect(upload).toHaveBeenCalledTimes(1)
  expect(timers.active().map((timer) => timer.ms)).toEqual([DAY_MS])
  await service.stop()
})

test("FIX-X #3 start scans persisted repos through the concurrency limiter", async () => {
  const db = memoryDb()
  for (const root of ["/a", "/b", "/c"]) {
    db.prepare("INSERT INTO watched_repos (repo_root, repository_id, remote_heads) VALUES (?, 'repo', '{}')").run(root)
  }
  const pending = deferred<null>()
  const scan = mock(async (_db: Db, _root: string) => pending.promise)
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), scan, setTimer: timers.setTimer })
  service.start()
  await flushMicrotasks()
  expect(scan).toHaveBeenCalledTimes(2)
  pending.resolve(null)
  await flushMicrotasks()
  expect(scan).toHaveBeenCalledTimes(3)
  expect(scan.mock.calls.map((call) => call[1])).toEqual(["/a", "/b", "/c"])
  await service.stop()
})

for (const failure of ["null", "throw"] as const) {
  test(`FIX-X #4 retries registration after ${failure}`, async () => {
    let calls = 0
    const register = mock(async () => {
      if (++calls === 1) {
        if (failure === "throw") throw new Error("offline")
        return null
      }
      return "/root"
    })
    const { service, scan } = scanFixture({ register })
    service.watchWorkspace("/workspace")
    await flushMicrotasks()
    service.watchWorkspace("/workspace")
    await flushMicrotasks()
    expect(register).toHaveBeenCalledTimes(2)
    expect(scan).toHaveBeenCalledTimes(1)
    await service.stop()
  })
}

test("FIX-X #10 watchWorkspace waits for registration including duplicate calls but not scans", async () => {
  const registration = deferred<string | null>()
  const scanning = deferred<null>()
  const register = mock(() => registration.promise)
  const { service } = scanFixture({ register, scan: () => scanning.promise })
  const first = service.watchWorkspace("/workspace")
  const second = service.watchWorkspace("/workspace")
  expect(first).toBeInstanceOf(Promise)
  expect(second).toBeInstanceOf(Promise)
  let settled = 0
  void first.then(() => { settled++ })
  void second.then(() => { settled++ })
  await flushMicrotasks()
  expect(settled).toBe(0)
  registration.resolve("/root")
  await Promise.all([first, second])
  expect(settled).toBe(2)
  await service.watchWorkspace("/workspace")
  expect(register).toHaveBeenCalledTimes(1)
  scanning.resolve(null)
  await service.stop()
})

test("FIX-X #10 watchWorkspace resolves when registration throws", async () => {
  const { service } = scanFixture({ register: async () => { throw new Error("offline") } })
  const result = service.watchWorkspace("/workspace")
  expect(result).toBeInstanceOf(Promise)
  await expect(result).resolves.toBeUndefined()
  await service.stop()
})

test("FIX-X #11 start purges expired rows before any timer fires", async () => {
  const db = memoryDb()
  db.prepare(`INSERT INTO ai_edits (id, project_id, request_id, call_id, model_name, file_path, line_hashes, ai_lines, created_at)
    VALUES ('old', 42, 'r', 'c', 'm', '/a', '[]', '[]', 0)`).run()
  db.prepare("INSERT INTO counted_lines (line_id, counted_at) VALUES ('old', 0)").run()
  db.prepare("INSERT INTO metric_outbox (event_id, payload_json, status, created_at) VALUES ('old', '{}', 'rejected', 0)").run()
  const timers = createFakeTimers()
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, now: () => 16 * DAY_MS })
  service.start()
  expect((db.prepare("SELECT COUNT(*) AS n FROM ai_edits").get() as { n: number }).n).toBe(0)
  expect((db.prepare("SELECT COUNT(*) AS n FROM counted_lines").get() as { n: number }).n).toBe(0)
  expect(outboxCount(db)).toBe(0)
  expect(timers.entries.every((timer) => !timer.fired)).toBe(true)
  await service.stop()
})

test("events left from the last run are sent soon after start", () => {
  const db = memoryDb()
  enqueue(db, { event_id: "e1", kind: "prompt", project_id: 42, model_name: "m", count: 1, occurred_at: "2026-12-12T03:00:00.000Z", detail_json: null })
  const timers = createFakeTimers()
  new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer }).start()
  expect(timers.active().map((t) => t.ms)).toEqual([DEBOUNCE_MS, DAY_MS])
})

test("a full batch is followed by the next one without waiting for the periodic timer", async () => {
  const db = memoryDb()
  const timers = createFakeTimers()
  const upload = mock(async () => emptyResult({ sent: 100, accepted: 100 }))
  const service = new MetricsService({ db, http: acceptingHttp(), setTimer: timers.setTimer, upload })
  service.start()
  timers.fireByMs(FIVE_MINUTES_MS)
  await flushMicrotasks()
  expect(timers.active().map((t) => t.ms)).toEqual([DAY_MS, DEBOUNCE_MS])
})

test("only the first prompt of a workspace is held, even when registration keeps failing", async () => {
  const register = mock(async () => null)
  const service = new MetricsService({ db: memoryDb(), http: acceptingHttp(), scan: mock(async () => null), register })
  const first = service.holdForWorkspace("/w")
  expect(first).not.toBeNull()
  await first
  await flushMicrotasks()
  expect(service.holdForWorkspace("/w")).toBeNull()
  expect(register).toHaveBeenCalledTimes(2)
})

for (const parentIsRepo of [false, true]) {
  test(`counts pushed lines in a repo nested in the workspace, parent is ${parentIsRepo ? "a repo" : "a plain folder"}`, async () => {
    const f = createGitFixture()
    const db = memoryDb()
    const service = new MetricsService({ db, http: acceptingHttp(), scan: scanRepo, register: registerRepo })
    try {
      // The fixture base is the workspace and the dev clone is the repo inside it
      if (parentIsRepo) f.sh(f.base, "init", "-q")
      await service.holdForWorkspace(f.base)

      const content = "const a = 1\nconst b = 2\n"
      const filePath = f.write(f.dev, "src/a.ts", content)
      service.onHarnessEvent({
        type: METRIC_EVENT_TYPES.FILE_WRITTEN,
        requestId: "r1",
        callId: "c1",
        projectId: 42,
        modelName: "deepseek-v3",
        filePath,
        after: content,
        occurredAt: "2026-12-12T03:00:00.000Z",
      })
      const watched = () => db.prepare("SELECT repo_root FROM watched_repos").all() as { repo_root: string }[]
      for (let i = 0; i < 100 && watched().length === 0; i += 1) await Bun.sleep(50)
      expect(watched()).toHaveLength(1)

      f.commit(f.dev, "add a")
      f.sh(f.dev, "push", "-q", "origin", "main")
      const submitted = () => db.prepare("SELECT 1 FROM metric_outbox WHERE payload_json LIKE '%code_submitted%'").all()
      for (let i = 0; i < 100 && submitted().length === 0; i += 1) {
        await scanRepo(db, watched()[0]!.repo_root)
        await Bun.sleep(50)
      }
      expect(submitted()).toHaveLength(1)
    } finally {
      await service.stop()
      f.cleanup()
    }
  }, 30_000)
}
