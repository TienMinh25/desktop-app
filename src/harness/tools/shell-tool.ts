import type { HarnessTool } from "../agent/tool-registry";
import type { ShellDialect } from "../execution/shell-selector";
import { snapshotBeforeWrites, verifyAndReportWrites, type PendingWrite } from "./shell-write-report";
import { definition, objectArgs, permissionRequest, stringArg } from "./tool-utils";

export const shellTool: HarnessTool = {
  definition: definition(
    "shell",
    "Run a command using the host operating system shell, starting in the selected workspace. Use for tests, builds, Git, or programs when dedicated tools do not cover the task. For ordinary reading, searching, and editing, prefer read, glob, grep, edit, write, or apply_patch when they support the task. Commands run with the desktop user OS permissions. Permission may be requested depending on policy. Default and maximum timeout: 120 seconds; combined output limit: 50,000 bytes.",
    {
      command: { type: "string" },
      timeoutMs: {
        type: "integer",
        minimum: 1000,
        maximum: 120000,
        description:
          "Optional timeout in milliseconds; defaults to 120,000 and is capped at 120,000",
      },
    },
    ["command"],
  ),
  async prepare(value) {
    const args = objectArgs(value),
      command = stringArg(args, "command");
    if (command.length > 20_000) throw new Error("Shell command exceeds the 20 KB limit");
    if (
      args.timeoutMs !== undefined &&
      (typeof args.timeoutMs !== "number" || !Number.isInteger(args.timeoutMs))
    )
      throw new Error("timeoutMs must be an integer");
    return {
      permissionRequests: [permissionRequest("shell", "run a shell command", command, true)],
    };
  },
  async execute(value, context) {
    const args = objectArgs(value),
      command = stringArg(args, "command");
    const timeoutMs = typeof args.timeoutMs === "number" ? args.timeoutMs : 120_000;
    let dialect: ShellDialect = "unknown";
    let pending: PendingWrite[] = [];
    try {
      dialect = context.environment.shellDialect?.() ?? "unknown";
      pending = await snapshotBeforeWrites(command, dialect, context);
    } catch {
      pending = [];
    }
    const result = await context.environment.runCommand(command, timeoutMs);
    try {
      await verifyAndReportWrites(pending, command, dialect, context, result.exitCode, result.timedOut);
    } catch {
      /* metric reporting must never affect command output */
    }
    return `exit=${result.exitCode ?? result.signal}\nstdout:\n${result.stdout || "(empty)"}\nstderr:\n${result.stderr || "(empty)"}${result.timedOut ? "\nCommand timed out after the configured limit (maximum 120 seconds)." : ""}${result.outputTruncated ? "\n[Output truncated after 50,000 bytes.]" : ""}`;
  },
};
