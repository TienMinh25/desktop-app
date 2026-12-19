import { resolve } from "node:path";
import { METRIC_FILE_MAX_BYTES } from "../../contracts/metric-events";
import type { ToolContext } from "../agent/tool-registry";
import type { ShellDialect } from "../execution/shell-selector";
import { looksLikeFileWrite, planLiteralWrites, type LiteralWrite } from "./literal-write-planner";
import { reportSafely } from "./tool-utils";

export interface PendingWrite {
  write: LiteralWrite;
  resolvedPath: string;
  before: string;
}

type ShellWriteMissReason = "unreadable" | "mismatch" | "unsupported" | "indirect_path";

let shellWriteMissCount = 0;

export function getShellWriteMissCount(): number {
  return shellWriteMissCount;
}

export function resetShellWriteMissCount(): void {
  shellWriteMissCount = 0;
}

function recordMiss(dialect: ShellDialect, reason: ShellWriteMissReason): void {
  shellWriteMissCount += 1;
  console.warn("[metrics] shell_write_miss", { count: shellWriteMissCount, dialect, reason });
}

function pathsEqual(left: string, right: string): boolean {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

function normalizeNewlines(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

async function readBeforeContent(context: ToolContext, resolvedPath: string): Promise<string | undefined> {
  try {
    return await context.environment.readTextFile(resolvedPath, METRIC_FILE_MAX_BYTES, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "";
    return undefined;
  }
}

export async function snapshotBeforeWrites(
  command: string,
  dialect: ShellDialect,
  context: ToolContext,
): Promise<PendingWrite[]> {
  const writes = planLiteralWrites(command, dialect);
  if (writes.length === 0) return [];
  const base = (await context.environment.resolvePath(".")).path;
  const pending: PendingWrite[] = [];
  for (const write of writes) {
    const resolved = await context.environment.resolvePath(write.path, true);
    if (!resolved.insideWorkspace) continue;
    if (!pathsEqual(resolved.path, resolve(base, write.path))) continue;
    const before = await readBeforeContent(context, resolved.path);
    if (before === undefined) continue;
    pending.push({ write, resolvedPath: resolved.path, before });
  }
  return pending;
}

export async function verifyAndReportWrites(
  pending: PendingWrite[],
  command: string,
  dialect: ShellDialect,
  context: ToolContext,
  exitCode: number | null,
  timedOut: boolean,
): Promise<void> {
  if (exitCode !== 0 || timedOut) return;
  if (pending.length === 0) {
    if (looksLikeFileWrite(command, dialect)) recordMiss(dialect, "unsupported");
    return;
  }
  for (const item of pending) {
    let after: string;
    try {
      // The destination may have become a symlink or moved since the snapshot.
      const current = await context.environment.resolvePath(item.write.path, true);
      if (!current.insideWorkspace || !pathsEqual(current.path, item.resolvedPath)) {
        recordMiss(dialect, "indirect_path");
        continue;
      }
      // readTextFile already drops one leading BOM, which is the tolerance D9 asks for.
      after = await context.environment.readTextFile(item.resolvedPath, METRIC_FILE_MAX_BYTES, true);
    } catch {
      recordMiss(dialect, "unreadable");
      continue;
    }
    if (normalizeNewlines(after) !== normalizeNewlines(item.write.content)) {
      recordMiss(dialect, "mismatch");
      continue;
    }
    reportSafely(context, { path: item.resolvedPath, before: item.before, after });
  }
}
