import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Db } from "../../../infrastructure/db/sqlite"
import { git, gitOk } from "./git"
import type { AiLine } from "./harness-events"
import { hashLine, normalizeFilePath, splitLines, stableId } from "./lines"
import { matchLinesDetailed } from "./match-lines"
import { enqueue, type MetricEvent, type SubmittedDetail } from "./store"

export interface CommitTally {
  commit: string
  byProject: Map<number, Map<string, number>>
}

export interface ScanResult {
  rewritten_refs: string[]
  commits: CommitTally[]
  events: MetricEvent[]
}

export function buildSubmittedEvents(input: {
  repositoryId: string
  commits: CommitTally[]
  now: number
  lineIds?: Map<number, string[]>
}): MetricEvent[] {
  const projects = new Map<number, SubmittedDetail["commits"]>()
  for (const commit of input.commits) {
    for (const [projectId, models] of commit.byProject) {
      const model_breakdown = [...models].filter(([, lines]) => lines > 0)
        .sort(([a], [b]) => a.localeCompare(b)).map(([model_name, lines]) => ({ model_name, lines }))
      const submitted_lines = model_breakdown.reduce((sum, model) => sum + model.lines, 0)
      if (submitted_lines === 0) continue
      const commits = projects.get(projectId) ?? []
      commits.push({ commit_hash: commit.commit, submitted_lines, model_breakdown })
      projects.set(projectId, commits)
    }
  }
  return [...projects].sort(([a], [b]) => a - b).map(([projectId, commits]) => ({
    event_id: stableId("code_submitted", input.repositoryId, String(projectId), ...commits.map((c) => c.commit_hash).sort(),
      ...(input.lineIds ? [createHash("sha256").update([...(input.lineIds.get(projectId) ?? [])].sort().join("\0")).digest("hex")] : [])),
    kind: "code_submitted",
    project_id: projectId,
    model_name: null,
    count: commits.reduce((sum, commit) => sum + commit.submitted_lines, 0),
    occurred_at: new Date(input.now).toISOString(),
    detail_json: { repository_id: input.repositoryId, commits },
  }))
}

// Normalize SSH, SCP, HTTPS, and local remote URLs into a stable host and path form
export function normalizeRemoteUrl(url: string): string {
  const raw = url.trim()
  // Keep local paths distinct because they identify repos on this machine
  if (/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(raw)) {
    return `local:${raw.replace(/\\/g, "/").replace(/\/+$/, "").replace(/\.git$/, "")}`
  }
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(raw)
  let host: string
  let path: string
  if (scp && scp[1] && scp[2] && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    host = scp[1]
    path = scp[2]
  } else {
    const parsed = new URL(raw)
    // Preserve non-default ports because different ports can host different repos
    host = parsed.host
    try {
      path = decodeURIComponent(parsed.pathname)
    } catch {
      path = parsed.pathname
    }
  }
  return `${host.toLowerCase()}/${path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "")}`
}

// Hash the lowercased normalized URL so path casing never splits a repository
export function repositoryId(url: string): string {
  return createHash("sha256").update(normalizeRemoteUrl(url).toLowerCase()).digest("hex")
}

// Remote calls can take minutes on slow machines, so they are never timed out
// shortcut: a stalled connection holds its scan slot until quit, add a long cap if that shows up
const NO_TIMEOUT = 0

async function lsRemote(root: string, signal?: AbortSignal): Promise<Record<string, string>> {
  const heads: Record<string, string> = {}
  for (const line of (await git(root, ["ls-remote", "--heads", "origin"], signal, NO_TIMEOUT)).split(/\r?\n/)) {
    signal?.throwIfAborted()
    const [sha, ref] = line.split("\t")
    if (sha && ref) heads[ref] = sha
  }
  return heads
}

// Store the first remote baseline for a workspace or return null when unusable
export async function registerRepo(db: Db, workspace: string, now = Date.now(), signal?: AbortSignal): Promise<string | null> {
  try {
    const rawRoot = (await git(workspace, ["rev-parse", "--show-toplevel"], signal)).trim()
    if (!rawRoot) return null
    if ((await git(rawRoot, ["rev-parse", "--is-shallow-repository"], signal)).trim() === "true") return null
    const url = (await git(rawRoot, ["remote", "get-url", "origin"], signal)).trim()
    if (!url) return null
    const root = normalizeFilePath(rawRoot)
    // Already watched with this origin, so keep its baseline and skip the network call
    if (db.prepare("SELECT 1 FROM watched_repos WHERE repo_root = ? AND repository_id = ?").get(root, repositoryId(url))) return root
    const heads = await lsRemote(rawRoot, signal)
    signal?.throwIfAborted()
    // A new origin needs a new baseline, the same one keeps the baseline it has
    db.prepare(`INSERT INTO watched_repos (repo_root, repository_id, remote_heads, last_scan_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (repo_root) DO UPDATE SET repository_id = excluded.repository_id,
        remote_heads = excluded.remote_heads, last_scan_at = excluded.last_scan_at
      WHERE watched_repos.repository_id != excluded.repository_id`).run(root, repositoryId(url), JSON.stringify(heads), now)
    return root
  } catch {
    signal?.throwIfAborted()
    return null
  }
}

const LOCAL_COMMIT = /^(?:commit(?: \([^)]+\))?:|cherry-pick:|rebase(?: -i)? \((?:pick|reword|edit|squash|fixup|continue)\):|am:|merge .*: Merge made by)/

async function localCommits(root: string, signal?: AbortSignal): Promise<Set<string>> {
  const result = new Set<string>()
  const out = await git(root, ["reflog", "show", "--all", "--format=%H%x00%gs"], signal)
  for (const line of splitLines(out)) {
    signal?.throwIfAborted()
    const [sha, subject] = line.split("\0")
    if (sha && LOCAL_COMMIT.test(subject ?? "")) result.add(sha)
  }
  return result
}

interface BlameLine {
  commit: string
  origPath: string
  origLine: number
  content: string
}

function decodeGitPath(path: string): string {
  if (!path.startsWith('"')) return path
  const escapes: Record<string, string> = {
    a: "\u0007", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r", '"': '"', "\\": "\\",
  }
  return path.slice(1, -1).replace(/\\([0-7]{3}|[abtnvfr"\\])/g, (_, escaped: string) =>
    escapes[escaped] ?? String.fromCharCode(parseInt(escaped, 8)))
}

async function blame(root: string, tip: string, file: string, signal?: AbortSignal): Promise<BlameLine[]> {
  const out = await git(root, ["-c", "core.quotePath=false", "blame", "--line-porcelain", tip, "--", file], signal)
  const result: BlameLine[] = []
  let header: Pick<BlameLine, "commit" | "origLine"> | undefined
  let origPath = file
  for (const row of out.split("\n")) {
    signal?.throwIfAborted()
    const h = /^([0-9a-f]{40,64}) (\d+) \d+/.exec(row)
    if (h?.[1] && h[2]) header = { commit: h[1], origLine: Number(h[2]) }
    else if (row.startsWith("filename ")) {
      origPath = decodeGitPath(row.slice(9))
    } else if (row.startsWith("\t") && header) result.push({ ...header, origPath, content: row.slice(1) })
  }
  return result
}

interface WatchedRepo {
  repository_id: string
  remote_heads: string
}

interface Candidate {
  commit: string
  projectId: number
  ai: AiLine
}

const running = new WeakMap<Db, Map<string, Promise<ScanResult | null>>>()

export function scanRepo(db: Db, root: string, now = Date.now(), signal?: AbortSignal): Promise<ScanResult | null> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  root = normalizeFilePath(root)
  let scans = running.get(db)
  if (!scans) {
    scans = new Map()
    running.set(db, scans)
  }
  const inFlight = scans.get(root)
  if (inFlight) return inFlight
  const promise = scanOnce(db, root, now, signal).finally(() => scans.delete(root))
  scans.set(root, promise)
  return promise
}

async function scanOnce(db: Db, root: string, now: number, signal?: AbortSignal): Promise<ScanResult | null> {
  try {
    signal?.throwIfAborted()
    const repo = db.prepare("SELECT repository_id, remote_heads FROM watched_repos WHERE repo_root = ?").get(root) as WatchedRepo | undefined
    if (!repo) throw new Error(`Repo not registered: ${root}`)
    return await scan(db, root, repo, now, signal)
  } catch (error) {
    signal?.throwIfAborted()
    db.prepare("UPDATE watched_repos SET failure_count = failure_count + 1, last_scan_at = ? WHERE repo_root = ?").run(now, root)
    throw error
  }
}

async function scan(db: Db, root: string, repo: WatchedRepo, now: number, signal?: AbortSignal): Promise<ScanResult | null> {
  const oldHeads = JSON.parse(repo.remote_heads) as Record<string, string>
  const heads = await lsRemote(root, signal)
  const moved = Object.entries(heads).filter(([ref, sha]) => oldHeads[ref] !== sha)
  const saveHeads = () => db.prepare("UPDATE watched_repos SET remote_heads = ?, last_scan_at = ?, failure_count = 0 WHERE repo_root = ?")
    .run(JSON.stringify(heads), now, root)
  const baselineUnchanged = () => (db.prepare("SELECT remote_heads FROM watched_repos WHERE repo_root = ?").get(root) as WatchedRepo | undefined)
    ?.remote_heads === repo.remote_heads
  signal?.throwIfAborted()
  if (moved.length === 0) {
    db.transaction(() => {
      if (baselineUnchanged()) saveHeads()
    }).immediate()
    return null
  }

  const hasCommit = (sha: string) => gitOk(root, ["cat-file", "-e", `${sha}^{commit}`], signal)
  for (const [, sha] of moved) {
    signal?.throwIfAborted()
    if (!(await hasCommit(sha))) await git(root, ["fetch", "--no-tags", "--no-write-fetch-head", "origin", sha], signal, NO_TIMEOUT)
  }
  const known: string[] = []
  for (const sha of new Set(Object.values(oldHeads))) {
    signal?.throwIfAborted()
    if (!(await hasCommit(sha))) await gitOk(root, ["fetch", "--no-tags", "--no-write-fetch-head", "origin", sha], signal, NO_TIMEOUT)
    if (await hasCommit(sha)) known.push(sha)
  }
  const rewritten: string[] = []
  const tips: string[] = []
  for (const [ref, sha] of moved) {
    signal?.throwIfAborted()
    const old = oldHeads[ref]
    if (old && (!known.includes(old) || !(await gitOk(root, ["merge-base", "--is-ancestor", old, sha], signal)))) rewritten.push(ref)
    else tips.push(sha)
  }

  const local = await localCommits(root, signal)
  const ours = new Set<string>()
  if (tips.length > 0) {
    const out = await git(root, ["rev-list", "--reverse", "--topo-order", ...tips, "--not", ...known], signal)
    for (const sha of splitLines(out)) if (local.has(sha)) ours.add(sha)
  }
  const candidates: Candidate[] = []
  const seenLines = new Set<string>()
  for (const tip of new Set(tips)) {
    signal?.throwIfAborted()
    const files = new Set<string>()
    for (const commit of ours) {
      signal?.throwIfAborted()
      if (!(await gitOk(root, ["merge-base", "--is-ancestor", commit, tip], signal))) continue
      const out = await git(root, ["diff-tree", "--root", "-r", "-c", "--no-commit-id", "--name-only", "-z", "--diff-filter=AMR", commit], signal)
      for (const file of out.split("\0")) if (file) files.add(file)
    }
    for (const file of files) {
      signal?.throwIfAborted()
      if (!(await gitOk(root, ["cat-file", "-e", `${tip}:${file}`], signal))) continue
      const current = await blame(root, tip, file, signal)
      const hashes = current.map((line) => hashLine(line.content))
      const paths = [...new Set([file, ...current.map((line) => line.origPath)])].map((path) => normalizeFilePath(join(root, path)))
      const edits = db.prepare(`SELECT project_id, line_hashes, ai_lines FROM ai_edits
        WHERE file_path IN (${paths.map(() => "?").join(",")}) ORDER BY created_at DESC, rowid DESC`).all(...paths) as Array<{
        project_id: number
        line_hashes: string
        ai_lines: string
      }>
      const decided = new Set<number>()
      const aiOf = new Map<number, Pick<Candidate, "ai" | "projectId">>()
      let exact = true
      for (const edit of edits) {
        signal?.throwIfAborted()
        const match = matchLinesDetailed(JSON.parse(edit.line_hashes) as string[], hashes)
        if (!match.exact) {
          exact = false
          break
        }
        const ai = new Map((JSON.parse(edit.ai_lines) as AiLine[]).map((line) => [line.line, line]))
        for (const [i, j] of match.pairs) {
          signal?.throwIfAborted()
          if (decided.has(j)) continue
          decided.add(j)
          const line = ai.get(i)
          if (line) aiOf.set(j, { ai: line, projectId: line.project_id ?? edit.project_id })
        }
      }
      if (!exact) continue
      current.forEach((line, j) => {
        if (!ours.has(line.commit)) return
        const key = `${line.commit}\0${line.origPath}\0${line.origLine}`
        if (seenLines.has(key)) return
        seenLines.add(key)
        const evidence = aiOf.get(j)
        if (evidence) candidates.push({ commit: line.commit, ...evidence })
      })
    }
  }

  // Recheck evidence IDs under the write lock before committing the baseline
  return db.transaction((): ScanResult | null => {
    signal?.throwIfAborted()
    if (!baselineUnchanged()) return null
    const perCommit = new Map<string, CommitTally>()
    const lineIds = new Map<number, string[]>()
    const mark = db.prepare("INSERT OR IGNORE INTO counted_lines (line_id, counted_at) VALUES (?, ?)")
    for (const { commit, projectId, ai } of candidates) {
      signal?.throwIfAborted()
      if (mark.run(ai.id, now).changes === 0) continue
      const ids = lineIds.get(projectId) ?? []
      ids.push(ai.id)
      lineIds.set(projectId, ids)
      const tally = perCommit.get(commit) ?? { commit, byProject: new Map<number, Map<string, number>>() }
      const models = tally.byProject.get(projectId) ?? new Map<string, number>()
      models.set(ai.model_name, (models.get(ai.model_name) ?? 0) + 1)
      tally.byProject.set(projectId, models)
      perCommit.set(commit, tally)
    }
    const commits = [...ours].flatMap((commit) => {
      const tally = perCommit.get(commit)
      return tally ? [tally] : []
    })
    const events = buildSubmittedEvents({ repositoryId: repo.repository_id, commits, now, lineIds })
    for (const event of events) enqueue(db, event, now)
    saveHeads()
    return { rewritten_refs: rewritten, commits, events }
  }).immediate()
}
