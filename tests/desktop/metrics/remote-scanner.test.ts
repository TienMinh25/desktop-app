import { Database } from "bun:sqlite"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { buildSubmittedEvents, registerRepo, scanRepo, type CommitTally } from "../../../src/desktop/main/metrics/remote-scanner"
import { stableId } from "../../../src/desktop/main/metrics/lines"
import { matchBudget } from "../../../src/desktop/main/metrics/match-lines"
import { handleHarnessEvent } from "../../../src/desktop/main/metrics/harness-events"
import type { MetricEvent } from "../../../src/desktop/main/metrics/store"
import { configureConnection, migrate, type Db } from "../../../src/infrastructure/db/sqlite"
import { createGitFixture, type GitFixture } from "./git-fixture"

function tally(commit: string, projects: Array<[number, Array<[string, number]>]>): CommitTally {
  return { commit, byProject: new Map(projects.map(([id, models]) => [id, new Map(models)])) }
}

test("one push mixing two projects gives one event per project with only its own commits", () => {
  const commits = [tally("first", [[42, [["B", 2], ["A", 3]]]]), tally("second", [[42, [["A", 2], ["B", 1]]], [43, [["C", 4]]]])]
  const events = buildSubmittedEvents({ repositoryId: "repo", commits, now: 1000 })
  expect(events).toEqual([
    {
      event_id: stableId("code_submitted", "repo", "42", "first", "second"),
      kind: "code_submitted", project_id: 42, model_name: null, count: 8,
      occurred_at: new Date(1000).toISOString(),
      detail_json: { repository_id: "repo", commits: [
        { commit_hash: "first", submitted_lines: 5, model_breakdown: [{ model_name: "A", lines: 3 }, { model_name: "B", lines: 2 }] },
        { commit_hash: "second", submitted_lines: 3, model_breakdown: [{ model_name: "A", lines: 2 }, { model_name: "B", lines: 1 }] },
      ] },
    },
    {
      event_id: stableId("code_submitted", "repo", "43", "second"),
      kind: "code_submitted", project_id: 43, model_name: null, count: 4,
      occurred_at: new Date(1000).toISOString(),
      detail_json: { repository_id: "repo", commits: [
        { commit_hash: "second", submitted_lines: 4, model_breakdown: [{ model_name: "C", lines: 4 }] },
      ] },
    },
  ])
})

test("buildSubmittedEvents event_id is stable for the same commits and project", () => {
  const commits = [tally("z", [[42, [["A", 2]]]]), tally("a", [[42, [["B", 1]]]])]
  const first = buildSubmittedEvents({ repositoryId: "repo", commits, now: 1 })
  const second = buildSubmittedEvents({ repositoryId: "repo", commits: [...commits].reverse(), now: 2 })
  expect(first[0]!.event_id).toBe(stableId("code_submitted", "repo", "42", "a", "z"))
  expect(second[0]!.event_id).toBe(first[0]!.event_id)
  expect(buildSubmittedEvents({ repositoryId: "repo", commits: [], now: 0 })).toEqual([])
  expect(buildSubmittedEvents({ repositoryId: "repo", commits: [tally("empty", [[42, [["A", 0]]]])], now: 0 })).toEqual([])
})

test("FIX-Z #7 submitted IDs distinguish line sets and ignore their order", () => {
  const input = { repositoryId: "repo", commits: [tally("commit", [[42, [["A", 2]]]])], now: 1 }
  const first = buildSubmittedEvents({ ...input, lineIds: new Map([[42, ["one", "two"]]]) })
  const reordered = buildSubmittedEvents({ ...input, lineIds: new Map([[42, ["two", "one"]]]) })
  const different = buildSubmittedEvents({ ...input, lineIds: new Map([[42, ["one", "three"]]]) })
  expect(first[0]!.event_id).toBe(reordered[0]!.event_id)
  expect(first[0]!.event_id).not.toBe(different[0]!.event_id)
})

describe("scanRepo", () => {
  let db: Db
  let f: GitFixture
  let clock: number

  beforeEach(async () => {
    db = new Database(":memory:") as unknown as Db
    configureConnection(db)
    migrate(db)
    db.exec("INSERT INTO projects (id, key, name, fetched_at) VALUES (42, 'P42', 'One', 0), (43, 'P43', 'Two', 0)")
    f = createGitFixture()
    clock = 1000
    await registerRepo(db, f.dev, clock)
  })

  afterEach(() => {
    db.close()
    f.cleanup()
  })

  function ai(file: string, after: string, before = "", model = "deepseek-v3", project = 42, root = f.dev) {
    f.write(root, file, after)
    handleHarnessEvent(db, {
      type: "metric.file_written", requestId: randomUUID(), callId: randomUUID(),
      projectId: project, modelName: model, filePath: join(root, file), before, after,
      occurredAt: new Date(++clock).toISOString(),
    }, clock)
  }

  function push(root = f.dev, branch = "main") {
    f.sh(root, "push", "-q", "origin", branch)
  }

  function submitted(): MetricEvent[] {
    return (db.prepare("SELECT payload_json FROM metric_outbox ORDER BY rowid").all() as Array<{ payload_json: string }>)
      .map((row) => JSON.parse(row.payload_json) as MetricEvent).filter((event) => event.kind === "code_submitted")
  }

  function counted(): number {
    return (db.prepare("SELECT count(*) AS n FROM counted_lines").get() as { n: number }).n
  }

  function state() {
    return db.prepare("SELECT remote_heads, failure_count, last_scan_at FROM watched_repos WHERE repo_root = ?").get(f.dev) as {
      remote_heads: string
      failure_count: number
      last_scan_at: number
    }
  }

  test("FIX-Z #9 aborted scan preserves remote heads and failure count", async () => {
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    db.exec("UPDATE watched_repos SET failure_count = 2")
    const baseline = state()
    const controller = new AbortController()
    controller.abort()
    await expect(scanRepo(db, f.dev, 2000, controller.signal)).rejects.toThrow()
    expect(state()).toEqual(baseline)
    expect(submitted()).toEqual([])
    expect(counted()).toBe(0)
  })

  test("FIX-Z #9 abort interrupts running git without changing scan state", async () => {
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    db.exec("UPDATE watched_repos SET failure_count = 2")
    const baseline = state()
    const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()
    const fakeBin = join(f.base, "abort-bin")
    const marker = join(f.base, "git-started")
    mkdirSync(fakeBin)
    writeFileSync(join(fakeBin, "git"), `#!/bin/sh
if [ "$3" = "merge-base" ]
then
  touch "${marker}"
  exec sleep 30
fi
exec "${realGit}" "$@"
`, { mode: 0o755 })
    const previousPath = process.env.PATH
    process.env.PATH = `${fakeBin}:${previousPath ?? ""}`
    const controller = new AbortController()
    const scanning = scanRepo(db, f.dev, 2000, controller.signal)
    try {
      const deadline = Date.now() + 10_000
      while (!existsSync(marker) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(existsSync(marker)).toBe(true)
      controller.abort()
      await expect(scanning).rejects.toThrow()
      expect(state()).toEqual(baseline)
      expect(counted()).toBe(0)
      expect(submitted()).toEqual([])
    } finally {
      controller.abort()
      await scanning.catch(() => {})
      process.env.PATH = previousPath
    }
  }, 20_000)

  test("FIX-Z #7 different tips expose two line subsets of the same commit", async () => {
    f.sh(f.dev, "checkout", "-q", "-b", "partial")
    ai("a.ts", "first AI line\nsecond AI line\n")
    const commit = f.commit(f.dev, "two AI lines")
    const evidence = db.prepare("SELECT ai_lines FROM ai_edits WHERE file_path = ?").get(join(f.dev, "a.ts")) as { ai_lines: string }
    const ids = (JSON.parse(evidence.ai_lines) as Array<{ id: string }>).map((line) => line.id).sort()
    f.write(f.dev, "a.ts", "first AI line\n")
    f.commit(f.dev, "hide second line")
    push(f.dev, "partial")
    const first = await scanRepo(db, f.dev)
    expect(first!.events[0]!.detail_json!.commits[0]!.commit_hash).toBe(commit)
    expect(counted()).toBe(1)
    f.sh(f.dev, "push", "-q", "origin", "--delete", "partial")
    await scanRepo(db, f.dev)
    f.sh(f.dev, "branch", "exposed", commit)
    push(f.dev, "exposed")
    const second = await scanRepo(db, f.dev)
    expect(second!.events[0]!.detail_json!.commits[0]!.commit_hash).toBe(commit)
    expect(counted()).toBe(2)
    expect(submitted()).toHaveLength(2)
    expect(submitted().map((event) => event.count)).toEqual([1, 1])
    expect(new Set(submitted().map((event) => event.event_id)).size).toBe(2)
    const countedIds = db.prepare("SELECT line_id FROM counted_lines ORDER BY line_id").all() as Array<{ line_id: string }>
    expect(countedIds.map((line) => line.line_id)).toEqual(ids)
  })

  test("15 AI lines, dev deletes 3 and writes 3, push counts 12", async () => {
    const lines = Array.from({ length: 15 }, (_, i) => `const ai${i} = ${i}`)
    ai("a.ts", lines.join("\n"))
    f.write(f.dev, "a.ts", [...lines.slice(0, 12), "human one", "human two", "human three"].join("\n"))
    const commit = f.commit(f.dev, "edited")
    push()
    const result = await scanRepo(db, f.dev, 2000)
    expect(result!.commits).toHaveLength(1)
    expect(result!.events[0]).toMatchObject({ kind: "code_submitted", model_name: null, count: 12, detail_json: {
      commits: [{ commit_hash: commit, submitted_lines: 12, model_breakdown: [{ model_name: "deepseek-v3", lines: 12 }] }],
    } })
    expect(counted()).toBe(12)
    expect(JSON.parse(state().remote_heads)).toEqual({ "refs/heads/main": commit })
    expect(state().last_scan_at).toBe(2000)
  })

  test("two commits by two models give commits[] with 5 and 3 lines and a matching count", async () => {
    ai("a.ts", "a1\na2\na3\na4\na5", "", "model-A")
    const first = f.commit(f.dev, "first")
    ai("b.ts", "b1\nb2", "", "model-A")
    ai("b.ts", "b1\nb2\nb3", "b1\nb2", "model-B")
    const second = f.commit(f.dev, "second")
    push()
    const result = await scanRepo(db, f.dev)
    const event = result!.events[0]!
    expect(event.count).toBe(8)
    expect(event.detail_json!.commits.map((c) => c.commit_hash)).toEqual([first, second])
    expect(event.detail_json!.commits.map((c) => c.submitted_lines)).toEqual([5, 3])
    expect(event.detail_json!.commits[1]!.model_breakdown).toEqual([{ model_name: "model-A", lines: 2 }, { model_name: "model-B", lines: 1 }])
    for (const c of event.detail_json!.commits) {
      expect(c.model_breakdown.reduce((sum, m) => sum + m.lines, 0)).toBe(c.submitted_lines)
    }
  })

  test("a teammate commit pulled and pushed again is not counted", async () => {
    ai("a.ts", "teammate line")
    f.write(f.colleague, "a.ts", "teammate line")
    f.commit(f.colleague, "teammate")
    push(f.colleague)
    f.sh(f.dev, "clean", "-fd")
    f.sh(f.dev, "pull", "-q", "--ff-only")
    push()
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
    expect(counted()).toBe(0)
  })

  test("a second scan with no push returns no event", async () => {
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    await scanRepo(db, f.dev)
    expect(await scanRepo(db, f.dev, 3000)).toBeNull()
    expect(submitted()).toHaveLength(1)
    expect(state()).toMatchObject({ last_scan_at: 3000, failure_count: 0 })
  })

  test("an AI line already counted is not counted again after delete and restore", async () => {
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    await scanRepo(db, f.dev)
    f.write(f.dev, "a.ts", "")
    f.commit(f.dev, "delete")
    push()
    await scanRepo(db, f.dev)
    f.write(f.dev, "a.ts", "one")
    f.commit(f.dev, "restore")
    push()
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
    expect(submitted()).toHaveLength(1)
    expect(counted()).toBe(1)
  })

  test("a new branch counts only its own commits", async () => {
    ai("a.ts", "main")
    f.commit(f.dev, "main")
    push()
    await scanRepo(db, f.dev)
    f.sh(f.dev, "checkout", "-q", "-b", "feature")
    ai("b.ts", "feature")
    const own = f.commit(f.dev, "feature")
    push(f.dev, "feature")
    const result = await scanRepo(db, f.dev)
    expect(result!.commits.map((c) => c.commit)).toEqual([own])
    expect(result!.events[0]!.count).toBe(1)
  })

  test("renaming an AI file in a later commit still matches its lines", async () => {
    ai("old file.ts", "first\nsecond")
    const origin = f.commit(f.dev, "ai")
    f.sh(f.dev, "mv", "old file.ts", "new file.ts")
    f.commit(f.dev, "rename")
    push()
    const result = await scanRepo(db, f.dev)
    expect(result!.events[0]!.count).toBe(2)
    expect(result!.commits.map((c) => c.commit)).toEqual([origin])
  })

  test.each(["old\tfile.ts", "old\nfile.ts", "old\u0007file.ts", "old\\123.ts", "tên.ts"])("renaming quoted Git path %j still finds the original evidence", async (file) => {
    ai(file, "first\nsecond")
    f.commit(f.dev, "ai")
    f.sh(f.dev, "mv", file, "new.ts")
    f.commit(f.dev, "rename")
    push()
    expect((await scanRepo(db, f.dev))!.events[0]!.count).toBe(2)
  })

  test("a force push reports the ref and adds no event", async () => {
    ai("a.ts", "first")
    f.commit(f.dev, "first")
    push()
    await scanRepo(db, f.dev)
    ai("a.ts", "second", "first")
    f.sh(f.dev, "add", ".")
    f.sh(f.dev, "commit", "-q", "--amend", "-m", "rewritten")
    f.sh(f.dev, "push", "-q", "--force", "origin", "main")
    expect(await scanRepo(db, f.dev)).toMatchObject({ rewritten_refs: ["refs/heads/main"], commits: [], events: [] })
    expect(submitted()).toHaveLength(1)
    expect(counted()).toBe(1)
  })

  test("two scans of one repo at the same time produce one event", async () => {
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    const [a, b] = await Promise.all([scanRepo(db, f.dev), scanRepo(db, f.dev)])
    expect(a).toBe(b)
    expect(submitted()).toHaveLength(1)
    expect(counted()).toBe(1)
  })

  test("a baseline commit missing locally is treated like a force push", async () => {
    db.prepare("UPDATE watched_repos SET remote_heads = ?").run(JSON.stringify({ "refs/heads/main": "1".repeat(40) }))
    ai("a.ts", "one")
    f.commit(f.dev, "one")
    push()
    expect(await scanRepo(db, f.dev)).toMatchObject({ rewritten_refs: ["refs/heads/main"], commits: [], events: [] })
    expect(counted()).toBe(0)
  })

  test("a merge commit that fixes a conflict counts only lines that match AI evidence", async () => {
    f.sh(f.dev, "checkout", "-q", "-b", "feature")
    f.write(f.dev, "README.md", "feature conflict\n")
    f.commit(f.dev, "feature")
    f.sh(f.dev, "checkout", "-q", "main")
    f.write(f.dev, "README.md", "main conflict\n")
    f.commit(f.dev, "main")
    expect(() => f.sh(f.dev, "merge", "--no-ff", "feature")).toThrow()
    ai("README.md", "resolved by AI\n")
    f.write(f.dev, "README.md", "resolved by AI\nresolved by human\n")
    const merge = f.commit(f.dev, "resolve")
    push()
    const result = await scanRepo(db, f.dev)
    expect(result!.events[0]!.count).toBe(1)
    expect(result!.commits.map((c) => c.commit)).toEqual([merge])
  })

  test("a push without AI lines adds no event", async () => {
    f.write(f.dev, "a.ts", "human")
    const commit = f.commit(f.dev, "human")
    push()
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
    expect(counted()).toBe(0)
    expect(JSON.parse(state().remote_heads)).toEqual({ "refs/heads/main": commit })
  })

  test("amend before push counts only the final surviving AI lines", async () => {
    ai("a.ts", "first\nsecond")
    f.commit(f.dev, "draft")
    f.write(f.dev, "a.ts", "first\nhuman")
    f.sh(f.dev, "add", ".")
    f.sh(f.dev, "commit", "-q", "--amend", "-m", "final")
    const final = f.sh(f.dev, "rev-parse", "HEAD").trim()
    push()
    const result = await scanRepo(db, f.dev)
    expect(result!.events[0]!.count).toBe(1)
    expect(result!.commits.map((c) => c.commit)).toEqual([final])
  })

  test("squash merge on the web does not recount the pushed branch", async () => {
    f.sh(f.dev, "checkout", "-q", "-b", "feature")
    ai("a.ts", "one\ntwo")
    f.commit(f.dev, "feature")
    push(f.dev, "feature")
    await scanRepo(db, f.dev)
    f.sh(f.colleague, "fetch", "-q", "origin")
    f.sh(f.colleague, "merge", "--squash", "origin/feature")
    f.commit(f.colleague, "web squash")
    push(f.colleague)
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
    expect(submitted()).toHaveLength(1)
    expect(counted()).toBe(2)
  })

  test("two clones of the same repo match only evidence from their own path", async () => {
    await registerRepo(db, f.colleague)
    ai("a.ts", "copied line")
    f.write(f.colleague, "a.ts", "copied line")
    f.commit(f.colleague, "copy")
    push(f.colleague)
    expect((await scanRepo(db, f.colleague))!.events).toEqual([])
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
    f.sh(f.dev, "reset", "--hard", "HEAD")
    f.sh(f.dev, "clean", "-fd")
    f.sh(f.dev, "pull", "-q", "--ff-only")
    ai("b.ts", "own line")
    f.commit(f.dev, "own")
    push()
    const [own, other] = await Promise.all([scanRepo(db, f.dev), scanRepo(db, f.colleague)])
    expect(own!.events[0]!.count).toBe(1)
    expect(other!.events).toEqual([])
    expect(counted()).toBe(1)
  })

  test.each(["counted_lines", "metric_outbox", "watched_repos"])("app closed mid-scan at %s rolls back and rescan neither doubles nor misses", async (table) => {
    ai("a.ts", "one\ntwo")
    const commit = f.commit(f.dev, "ai")
    push()
    const baseline = state().remote_heads
    const operation = table === "watched_repos" ? "UPDATE OF remote_heads" : "INSERT"
    db.exec(`CREATE TRIGGER interrupt_scan BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT, 'simulated interruption'); END`)
    await expect(scanRepo(db, f.dev)).rejects.toThrow("simulated interruption")
    expect(state().remote_heads).toBe(baseline)
    expect(state().failure_count).toBe(1)
    expect(counted()).toBe(0)
    expect(submitted()).toEqual([])
    db.exec("DROP TRIGGER interrupt_scan")
    expect((await scanRepo(db, f.dev))!.events[0]!.count).toBe(2)
    expect(JSON.parse(state().remote_heads)).toEqual({ "refs/heads/main": commit })
    expect(state().failure_count).toBe(0)
    expect(await scanRepo(db, f.dev)).toBeNull()
    expect(submitted()).toHaveLength(1)
    expect(counted()).toBe(2)
  })

  test.each(["INSERT OR IGNORE INTO counted_lines", "INSERT OR IGNORE INTO metric_outbox", "UPDATE watched_repos SET remote_heads"])("process exit after %s survives reopen and rescan", async (boundary) => {
    db.close()
    const dbPath = join(f.base, "metrics.sqlite")
    db = new Database(dbPath) as unknown as Db
    configureConnection(db)
    migrate(db)
    db.exec("INSERT INTO projects (id, key, name, fetched_at) VALUES (42, 'P42', 'One', 0)")
    await registerRepo(db, f.dev)
    ai("a.ts", "one\ntwo")
    const commit = f.commit(f.dev, "ai")
    push()
    const baseline = state().remote_heads
    const source = `
      import { Database } from "bun:sqlite"
      import { scanRepo } from "./src/desktop/main/metrics/remote-scanner"
      const db = new Database(${JSON.stringify(dbPath)})
      db.exec("PRAGMA journal_mode = WAL")
      const prepare = db.prepare.bind(db)
      db.prepare = (sql) => {
        const statement = prepare(sql)
        if (sql.startsWith(${JSON.stringify(boundary)})) {
          const run = statement.run.bind(statement)
          statement.run = (...values) => {
            run(...values)
            process.exit(73)
          }
        }
        return statement
      }
      await scanRepo(db, ${JSON.stringify(f.dev)})
    `
    const child = spawnSync(process.execPath, ["-e", source], { cwd: process.cwd(), encoding: "utf8", timeout: 30_000 })
    expect(child.stderr).toBe("")
    expect(child.status).toBe(73)
    db.close()
    db = new Database(dbPath) as unknown as Db
    configureConnection(db)
    expect(state().remote_heads).toBe(baseline)
    expect(counted()).toBe(0)
    expect(submitted()).toEqual([])
    expect((await scanRepo(db, f.dev))!.events[0]!.count).toBe(2)
    expect(JSON.parse(state().remote_heads)).toEqual({ "refs/heads/main": commit })
    expect(await scanRepo(db, f.dev)).toBeNull()
    expect(counted()).toBe(2)
    expect(submitted()).toHaveLength(1)
  })

  test("newest AI evidence decides before older evidence", async () => {
    ai("a.ts", "same line", "", "old")
    ai("a.ts", "same line", "", "new", 43)
    f.commit(f.dev, "latest")
    push()
    const result = await scanRepo(db, f.dev)
    expect(result!.events).toHaveLength(1)
    expect(result!.events[0]).toMatchObject({ project_id: 43, count: 1 })
  })

  test("newest non-AI evidence prevents older AI attribution", async () => {
    ai("a.ts", "same line")
    ai("a.ts", "same line", "same line", "new", 43, f.colleague)
    handleHarnessEvent(db, {
      type: "metric.file_written", requestId: randomUUID(), callId: randomUUID(), projectId: 43,
      modelName: "new", filePath: join(f.dev, "a.ts"), sourcePath: join(f.colleague, "a.ts"),
      before: "same line", after: "same line", occurredAt: new Date(++clock).toISOString(),
    }, clock)
    f.commit(f.dev, "latest")
    push()
    expect((await scanRepo(db, f.dev))!.events).toEqual([])
  })

  test("a killed merge-base mid-scan rejects and leaves remote_heads unchanged", async () => {
    ai("a.ts", "one\ntwo")
    f.commit(f.dev, "one")
    push()
    const baseline = state().remote_heads
    const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()
    const fakeBin = join(f.base, "fake-bin")
    mkdirSync(fakeBin, { recursive: true })
    writeFileSync(
      join(fakeBin, "git"),
      `#!/bin/sh\ncase "$*" in *" merge-base "*) kill -KILL $$ ;; esac\nexec "${realGit}" "$@"\n`,
      { mode: 0o755 },
    )
    const prevPath = process.env.PATH
    process.env.PATH = `${fakeBin}:${prevPath ?? ""}`
    try {
      await expect(scanRepo(db, f.dev, 2000)).rejects.toThrow()
    } finally {
      process.env.PATH = prevPath
    }
    expect(state().remote_heads).toBe(baseline)
    expect(state().failure_count).toBe(1)
    expect(submitted()).toEqual([])
    expect(counted()).toBe(0)
  })

  test("carried-over AI lines stay attributed to their originating project", async () => {
    db.exec("INSERT INTO projects (id, key, name, fetched_at) VALUES (1, 'P1', 'Project A', 0), (2, 'P2', 'Project B', 0)")
    const firstTen = Array.from({ length: 10 }, (_, i) => `const a${i} = ${i}`).join("\n")
    ai("shared.ts", firstTen, "", "deepseek-v3", 1)
    ai("shared.ts", `${firstTen}\nconst b0 = 0`, firstTen, "deepseek-v3", 2)
    f.commit(f.dev, "two projects")
    push()
    const result = await scanRepo(db, f.dev)
    expect(result!.events.map((e) => ({ project_id: e.project_id, count: e.count }))).toEqual([
      { project_id: 1, count: 10 },
      { project_id: 2, count: 1 },
    ])
  })

  test("an inexact match during scan skips the file and still advances remote_heads", async () => {
    const heavyA = Array.from({ length: 200 }, (_, i) => `line ${i % 3}`).join("\n")
    const heavyB = Array.from({ length: 200 }, (_, i) => `line ${(i * 2 + (i >> 2)) % 3}`).join("\n")
    ai("heavy.ts", heavyA)
    f.write(f.dev, "heavy.ts", heavyB)
    const commit = f.commit(f.dev, "reordered")
    push()
    const prev = matchBudget.maxWork
    matchBudget.maxWork = 10
    let result: Awaited<ReturnType<typeof scanRepo>>
    try {
      result = await scanRepo(db, f.dev, 2000)
    } finally {
      matchBudget.maxWork = prev
    }
    expect(result!.events).toEqual([])
    expect(counted()).toBe(0)
    expect(JSON.parse(state().remote_heads)).toEqual({ "refs/heads/main": commit })
    expect(state().failure_count).toBe(0)
  })
})
