import { dirname } from "node:path"
import { METRIC_EVENT_TYPES, type HarnessMetricEvent } from "../../../contracts/metric-events"
import type { Db } from "../../../infrastructure/db/sqlite"
import type { BackendHttpClient } from "../../../infrastructure/http/backend-http-client"
import { handleHarnessEvent } from "./harness-events"
import type { registerRepo, scanRepo } from "./remote-scanner"
import { purgeExpired } from "./store"
import { MAX_BATCH, uploadDelayMs, uploadOnce, type UploadResult } from "./uploader"

const UPLOAD_DEBOUNCE_MS = 5_000
const UPLOAD_INTERVAL_MS = 300_000
const PURGE_INTERVAL_MS = 86_400_000

type TimerHandle = { cancel(): void }
type SetTimer = (fn: () => void, ms: number) => TimerHandle
type UploadMode = "debounce" | "periodic" | "backoff"
type ScanRepoFn = typeof scanRepo
type RegisterRepoFn = typeof registerRepo

interface WatchedScan {
  root: string
  failures: number
  timer: TimerHandle | null
  queued: boolean
  running: boolean
}

export function scanDelayMs(failureCount: number, random: number): number {
  if (failureCount > 0) return Math.min(120_000 * 2 ** (failureCount - 1), 900_000)
  return 378_000 + 84_000 * random
}

function defaultSetTimer(fn: () => void, ms: number): TimerHandle {
  const timer = setTimeout(fn, ms)
  timer.unref?.()
  return { cancel: () => clearTimeout(timer) }
}

export interface MetricsServiceDeps {
  db: Db
  http: Pick<BackendHttpClient, "postSerialized">
  now?: () => number
  random?: () => number
  setTimer?: SetTimer
  scan?: ScanRepoFn
  register?: RegisterRepoFn
  upload?: typeof uploadOnce
  isCurrentAccount?: () => boolean
}

export class MetricsService {
  private readonly db: Db
  private readonly http: Pick<BackendHttpClient, "postSerialized">
  private readonly now: () => number
  private readonly setTimer: SetTimer
  private readonly upload: typeof uploadOnce
  private readonly isCurrentAccount: () => boolean

  private readonly scan?: ScanRepoFn
  private readonly register?: RegisterRepoFn
  private readonly random: () => number
  private readonly workspaces = new Set<string>()
  private readonly heldWorkspaces = new Set<string>()
  private readonly registrations = new Set<Promise<void>>()
  private readonly workspaceRegistrations = new Map<string, Promise<void>>()
  private readonly repos = new Map<string, WatchedScan>()
  private readonly scanQueue: WatchedScan[] = []
  private readonly scanRuns = new Set<Promise<void>>()
  private readonly workController = new AbortController()

  private started = false
  private stopped = false
  private paused = false
  private needsLogin = false
  private uploadFailures = 0
  private uploadQueued = false
  private uploadImmediate = false
  private uploadTimer: TimerHandle | null = null
  private uploadMode: UploadMode | null = null
  private purgeTimer: TimerHandle | null = null
  private uploadRun: Promise<void> | null = null
  private uploadController: AbortController | null = null

  constructor(deps: MetricsServiceDeps) {
    this.scan = deps.scan
    this.register = deps.register
    this.random = deps.random ?? Math.random
    this.db = deps.db
    this.http = deps.http
    this.now = deps.now ?? (() => Date.now())
    this.setTimer = deps.setTimer ?? defaultSetTimer
    this.upload = deps.upload ?? uploadOnce
    this.isCurrentAccount = deps.isCurrentAccount ?? (() => true)
  }

  onHarnessEvent(event: HarnessMetricEvent): void {
    if (this.stopped) return
    try {
      handleHarnessEvent(this.db, event, this.now())
    } catch {
      return
    }
    // The workspace may only contain the repo, so watch the one that owns the written file
    // shortcut: a push that lands before this baseline is read is missed, discover nested repos at submit if that shows up
    if (event.type === METRIC_EVENT_TYPES.FILE_WRITTEN && event.after !== undefined) {
      void this.watchWorkspace(dirname(event.filePath))
    }
    this.requestUpload()
  }

  private requestUpload(): void {
    if (this.stopped || this.paused || this.needsLogin) return
    if (this.uploadRun) {
      this.uploadQueued = true
      return
    }
    if (this.uploadMode === "debounce" || this.uploadMode === "backoff") return
    this.scheduleUpload(UPLOAD_DEBOUNCE_MS, "debounce")
  }

  get isPaused(): boolean {
    return this.paused
  }

  // Only the first prompt of a workspace waits, a broken remote must not slow every prompt
  holdForWorkspace(path: string): Promise<void> | null {
    const first = !this.heldWorkspaces.has(path)
    this.heldWorkspaces.add(path)
    const registration = this.watchWorkspace(path)
    return first ? registration : null
  }

  watchWorkspace(path: string): Promise<void> {
    if (this.stopped || !this.scan || !this.register) return Promise.resolve()
    const pending = this.workspaceRegistrations.get(path)
    if (pending) return pending
    if (this.workspaces.has(path)) return Promise.resolve()
    this.workspaces.add(path)
    const register = this.register
    const run = (async () => {
      try {
        const root = await register(this.db, path, this.now(), this.workController.signal)
        if (!root) {
          this.workspaces.delete(path)
          return
        }
        if (this.stopped || this.repos.has(root)) return
        const repo: WatchedScan = { root, failures: 0, timer: null, queued: false, running: false }
        this.repos.set(root, repo)
        this.queueScan(repo)
      } catch {
        this.workspaces.delete(path)
      }
    })()
    this.registrations.add(run)
    this.workspaceRegistrations.set(path, run)
    void run.finally(() => {
      this.registrations.delete(run)
      this.workspaceRegistrations.delete(path)
    })
    return run
  }

  private scheduleScan(repo: WatchedScan): void {
    if (this.stopped || !this.started) return
    repo.timer?.cancel()
    repo.timer = this.setTimer(() => {
      repo.timer = null
      this.queueScan(repo)
    }, scanDelayMs(repo.failures, this.random()))
  }

  private queueScan(repo: WatchedScan): void {
    if (this.stopped || repo.queued || repo.running) return
    repo.queued = true
    this.scanQueue.push(repo)
    this.drainScans()
  }

  private drainScans(): void {
    while (!this.stopped && this.scan && this.scanRuns.size < 2 && this.scanQueue.length) {
      const repo = this.scanQueue.shift()!
      repo.queued = false
      if (!this.isCurrentAccount()) {
        this.scheduleScan(repo)
        continue
      }
      repo.running = true
      const scan = this.scan
      const run = Promise.resolve().then(async () => {
        if (this.stopped || !this.isCurrentAccount()) return
        try {
          const result = await scan(this.db, repo.root, this.now(), this.workController.signal)
          repo.failures = 0
          if (result?.rewritten_refs.length) {
            console.warn("[metrics] rewritten_refs", repo.root, result.rewritten_refs)
          }
          this.requestUpload()
        } catch {
          if (!this.workController.signal.aborted) repo.failures += 1
        }
      }).finally(() => {
        repo.running = false
        this.scanRuns.delete(run)
        this.scheduleScan(repo)
        this.drainScans()
      })
      this.scanRuns.add(run)
    }
  }

  start(): void {
    if (this.stopped || this.started) return
    this.started = true
    if (!this.paused && !this.needsLogin && !this.uploadRun && !this.uploadTimer) {
      const backlog = this.db.prepare("SELECT 1 FROM metric_outbox WHERE status = 'pending' LIMIT 1").get()
      this.scheduleUpload(backlog ? UPLOAD_DEBOUNCE_MS : UPLOAD_INTERVAL_MS, backlog ? "debounce" : "periodic")
    }
    try {
      purgeExpired(this.db, this.now())
    } catch {
      // Retry cleanup on the next daily tick
    }
    this.schedulePurge()
    const persisted = this.db.prepare("SELECT repo_root FROM watched_repos").all() as { repo_root: string }[]
    for (const { repo_root: root } of persisted) {
      if (this.repos.has(root)) continue
      const repo: WatchedScan = { root, failures: 0, timer: null, queued: false, running: false }
      this.repos.set(root, repo)
      this.queueScan(repo)
    }
    for (const repo of this.repos.values()) {
      if (!repo.running && !repo.queued && !repo.timer) this.scheduleScan(repo)
    }
  }

  async pause(): Promise<void> {
    this.paused = true
    this.cancelUploadTimer()
    this.uploadQueued = false
    this.uploadImmediate = false
    this.uploadController?.abort()
    await this.uploadRun
  }

  resumeAfterLogin(): void {
    if (this.stopped || !this.isCurrentAccount()) return
    this.paused = false
    this.needsLogin = false
    this.uploadFailures = 0
    this.cancelUploadTimer()
    if (this.uploadRun) {
      this.uploadImmediate = true
      return
    }
    void this.runUpload()
  }

  async stop(): Promise<void> {
    this.workController.abort()
    this.stopped = true
    this.cancelUploadTimer()
    this.cancelPurgeTimer()
    this.uploadController?.abort()
    for (const repo of this.repos.values()) {
      repo.timer?.cancel()
      repo.timer = null
    }
    this.scanQueue.length = 0
    await Promise.all([...this.registrations, ...this.scanRuns, this.uploadRun])
  }

  private scheduleUpload(delayMs: number, mode: UploadMode): void {
    if (this.stopped || this.paused || this.needsLogin) return
    this.cancelUploadTimer()
    this.uploadMode = mode
    this.uploadTimer = this.setTimer(() => {
      this.uploadTimer = null
      this.uploadMode = null
      void this.runUpload()
    }, delayMs)
  }

  private cancelUploadTimer(): void {
    this.uploadTimer?.cancel()
    this.uploadTimer = null
    this.uploadMode = null
  }

  private schedulePurge(): void {
    if (this.stopped) return
    this.cancelPurgeTimer()
    this.purgeTimer = this.setTimer(() => {
      this.purgeTimer = null
      if (this.stopped) return
      try {
        purgeExpired(this.db, this.now())
      } catch {
        // Retry cleanup on the next daily tick
      }
      this.schedulePurge()
    }, PURGE_INTERVAL_MS)
  }

  private cancelPurgeTimer(): void {
    this.purgeTimer?.cancel()
    this.purgeTimer = null
  }

  private runUpload(): Promise<void> {
    if (this.stopped || this.paused || this.needsLogin) return Promise.resolve()
    if (!this.isCurrentAccount()) {
      if (this.started && !this.uploadTimer) {
        this.scheduleUpload(UPLOAD_INTERVAL_MS, "periodic")
      }
      return Promise.resolve()
    }
    if (this.uploadRun) return this.uploadRun

    this.cancelUploadTimer()
    const controller = new AbortController()
    this.uploadController = controller

    const run = (async () => {
      let result: UploadResult | null = null
      try {
        result = await this.upload(this.db, this.http, controller.signal)
      } catch {
        // Treat unexpected errors as retryable backoff
      } finally {
        this.uploadController = null
        this.uploadRun = null
      }

      if (this.stopped || this.paused) return
      if (this.uploadImmediate) {
        this.uploadImmediate = false
        this.uploadQueued = false
        this.uploadFailures = 0
        void this.runUpload()
        return
      }
      if (result?.needsLogin) {
        this.needsLogin = true
        this.uploadFailures = 0
        this.uploadQueued = false
        this.cancelUploadTimer()
        return
      }
      if (!result || result.retryLater) {
        this.uploadFailures += 1
        this.uploadQueued = false
        this.scheduleUpload(uploadDelayMs(this.uploadFailures), "backoff")
        return
      }

      this.uploadFailures = 0
      if (this.uploadQueued || result.sent === MAX_BATCH) {
        this.uploadQueued = false
        this.scheduleUpload(UPLOAD_DEBOUNCE_MS, "debounce")
        return
      }
      if (this.started) {
        this.scheduleUpload(UPLOAD_INTERVAL_MS, "periodic")
      }
    })()

    this.uploadRun = run
    return run
  }
}
