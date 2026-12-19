import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)

// Run git without a shell, without credential prompts, and with a timeout (0 = none)
export async function git(cwd: string, args: string[], signal?: AbortSignal, timeout = 30_000): Promise<string> {
  signal?.throwIfAborted()
  const { stdout } = await run("git", ["-C", cwd, ...args], {
    signal,
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: {
      ...process.env,
      // Disable GUI askpass so background scans fail fast instead of prompting
      GIT_ASKPASS: "",
      SSH_ASKPASS: "",
      SSH_ASKPASS_REQUIRE: "never",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
    },
  })
  signal?.throwIfAborted()
  return stdout
}

export async function gitOk(cwd: string, args: string[], signal?: AbortSignal, timeout?: number): Promise<boolean> {
  try {
    await git(cwd, args, signal, timeout)
    return true
  } catch (error) {
    signal?.throwIfAborted()
    const err = error as { code?: unknown; killed?: unknown; signal?: unknown } | null
    // Return false only when git ran and exited with a non-zero numeric status
    if (err && typeof err === "object" && typeof err.code === "number" && err.code !== 0 && !err.killed && !err.signal) {
      return false
    }
    throw error
  }
}
