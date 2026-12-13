import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

export interface GitFixture {
  base: string
  remote: string
  dev: string
  colleague: string
  initialCommit: string
  sh: (cwd: string, ...args: string[]) => string
  write: (cwd: string, file: string, content: string) => string
  read: (cwd: string, file: string) => string
  commit: (cwd: string, message: string) => string
  cleanup: () => void
}

export function gitSync(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c", "user.name=dev",
      "-c", "user.email=dev@example.com",
      "-c", "commit.gpgsign=false",
      "-c", "tag.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  )
}

// Create a bare remote, a dev clone, and a colleague clone in a temp dir
export function createGitFixture(prefix = "loc-los-test-"): GitFixture {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  const remote = join(base, "remote.git")
  const dev = join(base, "dev")
  const colleague = join(base, "colleague")

  gitSync(base, "init", "-q", "--bare", "-b", "main", remote)
  gitSync(base, "clone", "-q", `file://${remote}`, "dev")
  writeFileSync(join(dev, "README.md"), "# demo\n")
  gitSync(dev, "add", ".")
  gitSync(dev, "commit", "-q", "-m", "init")
  const initialCommit = gitSync(dev, "rev-parse", "HEAD").trim()
  gitSync(dev, "push", "-q", "-u", "origin", "main")
  gitSync(base, "clone", "-q", `file://${remote}`, "colleague")

  const write = (cwd: string, file: string, content: string): string => {
    const full = join(cwd, file)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
    return full
  }

  const read = (cwd: string, file: string): string => readFileSync(join(cwd, file), "utf8")

  const commit = (cwd: string, message: string): string => {
    gitSync(cwd, "add", "-A")
    gitSync(cwd, "commit", "-q", "-m", message)
    return gitSync(cwd, "rev-parse", "HEAD").trim()
  }

  const cleanup = (): void => {
    rmSync(base, { recursive: true, force: true })
  }

  return { base, remote, dev, colleague, initialCommit, sh: gitSync, write, read, commit, cleanup }
}
