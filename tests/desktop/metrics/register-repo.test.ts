import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { git, gitOk } from "../../../src/desktop/main/metrics/git"
import { normalizeFilePath } from "../../../src/desktop/main/metrics/lines"
import {
  normalizeRemoteUrl,
  registerRepo,
  repositoryId,
} from "../../../src/desktop/main/metrics/remote-scanner"
import { configureConnection, migrate, type Db } from "../../../src/infrastructure/db/sqlite"
import { createGitFixture, gitSync, type GitFixture } from "./git-fixture"

let db: Db
let fixtures: GitFixture[] = []
let tempDirs: string[] = []

test("FIX-Z #9 git and gitOk propagate an already aborted signal", async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(git(process.cwd(), ["--version"], controller.signal)).rejects.toThrow()
  await expect(gitOk(process.cwd(), ["--version"], controller.signal)).rejects.toThrow()
})

test("FIX-Z #9 aborted registration rejects without storing a baseline", async () => {
  const fixture = makeFixture()
  const controller = new AbortController()
  controller.abort()
  await expect(registerRepo(db, fixture.dev, 2000, controller.signal)).rejects.toThrow()
  expect(db.prepare("SELECT repo_root FROM watched_repos").all()).toEqual([])
})

beforeEach(() => {
  db = new Database(":memory:") as unknown as Db
  configureConnection(db)
  migrate(db)
  fixtures = []
  tempDirs = []
})

afterEach(() => {
  db.close()
  for (const fixture of fixtures) fixture.cleanup()
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})

function makeFixture(): GitFixture {
  const fixture = createGitFixture()
  fixtures.push(fixture)
  return fixture
}

function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "loc-los-dir-")))
  tempDirs.push(dir)
  return dir
}

test.each([
  ["git@github.com:TienMinh25/desktop-app.git"],
  ["ssh://git@github.com/TienMinh25/desktop-app.git"],
  ["https://user:token@GitHub.com/TienMinh25/desktop-app"],
])("normalizeRemoteUrl turns %s into github.com/TienMinh25/desktop-app", (url) => {
  expect(normalizeRemoteUrl(url)).toBe("github.com/TienMinh25/desktop-app")
})

test("repositoryId is the SHA-256 of the normalized URL and never contains the URL, user or token", () => {
  const id = repositoryId("https://user:token@GitHub.com/TienMinh25/desktop-app.git")
  expect(id).toBe(createHash("sha256").update("github.com/tienminh25/desktop-app").digest("hex"))
  expect(id).toMatch(/^[0-9a-f]{64}$/)
  expect(id).not.toContain("github")
  expect(id).not.toContain("user")
  expect(id).not.toContain("token")
})

test("repositoryId ignores the case of the whole path", () => {
  expect(repositoryId("git@github.com:TienMinh25/Desktop-App.git")).toBe(
    repositoryId("https://github.com/tienminh25/desktop-app"),
  )
})

test("normalizeRemoteUrl keeps a local path remote distinct per path", () => {
  expect(normalizeRemoteUrl("/srv/repo-a.git")).toBe("local:/srv/repo-a")
  expect(normalizeRemoteUrl("/srv/repo-b.git")).toBe("local:/srv/repo-b")
  expect(normalizeRemoteUrl("/srv/repo-a.git")).not.toBe(normalizeRemoteUrl("/srv/repo-b.git"))
  expect(normalizeRemoteUrl("C:\\repo\\app.git")).toBe("local:C:/repo/app")
  expect(normalizeRemoteUrl("ssh://git@host:2222/team/app.git")).toBe("host:2222/team/app")
  expect(normalizeRemoteUrl("ssh://git@host/%ZZ")).toBe("host/%ZZ")
})

test("registerRepo stores the root, repository id and first remote heads", async () => {
  const fixture = makeFixture()
  const root = await registerRepo(db, fixture.dev, 1000)
  const expectedRoot = normalizeFilePath(fixture.dev)
  expect(root).toBe(expectedRoot)

  const row = db.prepare("SELECT repo_root, repository_id, remote_heads, last_scan_at, failure_count FROM watched_repos").get() as {
    repo_root: string
    repository_id: string
    remote_heads: string
    last_scan_at: number
    failure_count: number
  }
  expect(row.repo_root).toBe(expectedRoot)
  expect(row.repository_id).toBe(repositoryId(`file://${fixture.remote}`))
  expect(JSON.parse(row.remote_heads)).toEqual({ "refs/heads/main": fixture.initialCommit })
  expect(row.last_scan_at).toBe(1000)
  expect(row.failure_count).toBe(0)
})

test("registerRepo called twice keeps the first baseline", async () => {
  const fixture = makeFixture()
  await registerRepo(db, fixture.dev, 1000)

  fixture.write(fixture.dev, "a.ts", "export const a = 1\n")
  fixture.commit(fixture.dev, "second")
  fixture.sh(fixture.dev, "push", "-q", "origin", "main")

  const secondRoot = await registerRepo(db, fixture.dev, 2000)
  expect(secondRoot).toBe(normalizeFilePath(fixture.dev))

  const row = db.prepare("SELECT remote_heads, last_scan_at FROM watched_repos").get() as {
    remote_heads: string
    last_scan_at: number
  }
  expect(JSON.parse(row.remote_heads)).toEqual({ "refs/heads/main": fixture.initialCommit })
  expect(row.last_scan_at).toBe(1000)
})

test("registerRepo returns null for a folder that is not a git repo", async () => {
  const dir = makeTempDir()
  expect(await registerRepo(db, dir)).toBeNull()
  expect(db.prepare("SELECT count(*) AS n FROM watched_repos").get()).toEqual({ n: 0 })
})

test("registerRepo returns null for a repo without origin", async () => {
  const dir = makeTempDir()
  gitSync(dir, "init", "-q", "-b", "main")
  expect(await registerRepo(db, dir)).toBeNull()
  expect(db.prepare("SELECT count(*) AS n FROM watched_repos").get()).toEqual({ n: 0 })
})

test("registerRepo returns null for a shallow clone", async () => {
  const fixture = makeFixture()
  fixture.write(fixture.dev, "a.ts", "export const a = 1\n")
  fixture.commit(fixture.dev, "second")
  fixture.sh(fixture.dev, "push", "-q", "origin", "main")

  const shallow = join(fixture.base, "shallow")
  gitSync(fixture.base, "clone", "-q", "--depth", "1", `file://${fixture.remote}`, shallow)
  expect(gitSync(shallow, "rev-parse", "--is-shallow-repository").trim()).toBe("true")

  expect(await registerRepo(db, shallow)).toBeNull()
  expect(db.prepare("SELECT count(*) AS n FROM watched_repos").get()).toEqual({ n: 0 })
})

test("registerRepo returns null when git is not on PATH", async () => {
  const fixture = makeFixture()
  // Use an empty directory because macOS falls back to /usr/bin on empty PATH
  const emptyBin = makeTempDir()
  const prevPath = process.env.PATH
  process.env.PATH = emptyBin
  try {
    expect(await registerRepo(db, fixture.dev)).toBeNull()
  } finally {
    process.env.PATH = prevPath
  }
  expect(db.prepare("SELECT count(*) AS n FROM watched_repos").get()).toEqual({ n: 0 })
})

test("git never prompts for credentials", async () => {
  const dir = makeTempDir()
  const repo = join(dir, "repo")
  mkdirSync(repo)
  gitSync(repo, "init", "-q", "-b", "main")
  gitSync(repo, "remote", "add", "origin", "https://127.0.0.1:1/x.git")

  const startedAt = Date.now()
  const ok = await gitOk(repo, ["ls-remote", "--heads", "origin"])
  expect(ok).toBe(false)
  expect(Date.now() - startedAt).toBeLessThan(30_000)
})

test("gitOk rejects when git is not on PATH", async () => {
  const fixture = makeFixture()
  // Use an empty directory because macOS falls back to /usr/bin on empty PATH
  const emptyBin = makeTempDir()
  const prevPath = process.env.PATH
  process.env.PATH = emptyBin
  try {
    await expect(gitOk(fixture.dev, ["rev-parse", "--git-dir"])).rejects.toThrow()
  } finally {
    process.env.PATH = prevPath
  }
})

test("gitOk returns false for a real non-zero exit", async () => {
  const fixture = makeFixture()
  expect(await gitOk(fixture.dev, ["cat-file", "-e", `${"0".repeat(40)}^{commit}`])).toBe(false)
})

test("registering again after origin changed stores the new repository", async () => {
  const fixture = makeFixture()
  const other = makeFixture()
  const root = await registerRepo(db, fixture.dev, 1000)
  const before = db.prepare("SELECT repository_id FROM watched_repos WHERE repo_root = ?").get(root) as { repository_id: string }
  const url = gitSync(other.dev, "remote", "get-url", "origin").trim()
  gitSync(fixture.dev, "remote", "set-url", "origin", url)
  await registerRepo(db, fixture.dev, 2000)
  const after = db.prepare("SELECT repository_id FROM watched_repos WHERE repo_root = ?").get(root) as { repository_id: string }
  expect(after.repository_id).toBe(repositoryId(url))
  expect(after.repository_id).not.toBe(before.repository_id)
})
