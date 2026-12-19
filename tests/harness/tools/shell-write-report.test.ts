import { beforeEach, expect, it, spyOn } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { METRIC_FILE_MAX_BYTES } from "../../../src/contracts/metric-events";
import {
  getShellWriteMissCount,
  resetShellWriteMissCount,
  snapshotBeforeWrites,
  verifyAndReportWrites,
} from "../../../src/harness/tools/shell-write-report";
import { createToolTestContext } from "./tool-test-context";

beforeEach(() => {
  resetShellWriteMissCount();
});

it("snapshots before content prior to command execution", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\n");
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    expect(pending).toEqual([
      {
        write: { path: "out.txt", content: "new\n" },
        resolvedPath: resolved.path,
        before: "old\n",
      },
    ]);
    await writeFile(resolved.path, "new\n");
    expect(pending[0]?.before).toBe("old\n");
  } finally {
    await testContext.cleanup();
  }
});

it("records empty before content when destination file is missing (ENOENT)", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    expect(pending).toEqual([
      {
        write: { path: "out.txt", content: "new\n" },
        resolvedPath: resolved.path,
        before: "",
      },
    ]);
  } finally {
    await testContext.cleanup();
  }
});

it("drops oversized destination files without incrementing miss count during snapshot", async () => {
  const testContext = await createToolTestContext();
  try {
    await writeFile(join(testContext.context.workspacePath, "out.txt"), "a".repeat(METRIC_FILE_MAX_BYTES + 1));
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    expect(pending).toEqual([]);
    expect(getShellWriteMissCount()).toBe(0);
  } finally {
    await testContext.cleanup();
  }
});

it("drops invalid UTF-8 and binary destination files during snapshot", async () => {
  const testContext = await createToolTestContext();
  try {
    await writeFile(join(testContext.context.workspacePath, "out.txt"), Buffer.from([0xff, 0xfe, 0x61]));
    const invalidUtf8 = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    expect(invalidUtf8).toEqual([]);

    await writeFile(join(testContext.context.workspacePath, "bin.txt"), Buffer.from("abc\0def", "utf8"));
    const binaryFile = await snapshotBeforeWrites("echo 'new' > bin.txt", "bash", testContext.context);
    expect(binaryFile).toEqual([]);
    expect(getShellWriteMissCount()).toBe(0);
  } finally {
    await testContext.cleanup();
  }
});

it("drops symlinked, indirect, or outside-workspace destination paths during snapshot", async () => {
  const testContext = await createToolTestContext();
  try {
    const originalResolvePath = testContext.context.environment.resolvePath.bind(testContext.context.environment);
    const base = (await originalResolvePath(".")).path;

    testContext.context.environment.resolvePath = async (input, allowMissing) => {
      if (input === ".") return originalResolvePath(input, allowMissing);
      return { path: resolve(base, "other-target.txt"), insideWorkspace: true };
    };
    expect(await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context)).toEqual([]);

    testContext.context.environment.resolvePath = async (input, allowMissing) => {
      if (input === ".") return originalResolvePath(input, allowMissing);
      return { path: resolve(base, "..", "outside.txt"), insideWorkspace: false };
    };
    expect(await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context)).toEqual([]);
    expect(getShellWriteMissCount()).toBe(0);
  } finally {
    await testContext.cleanup();
  }
});

it("counts unsupported write-looking commands when pending is empty and exitCode is 0", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    resetShellWriteMissCount();
    await verifyAndReportWrites([], "echo 'hi' > f.txt && echo 'bye' > f.txt", "bash", testContext.context, 0, false);
    expect(getShellWriteMissCount()).toBe(1);
    expect(testContext.fileWrites).toEqual([]);

    await verifyAndReportWrites([], "ls -la", "bash", testContext.context, 0, false);
    expect(getShellWriteMissCount()).toBe(1);
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("skips reporting and miss counting on non-zero exit, null exit, or timeout", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\n");
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    await writeFile(resolved.path, "new\n");

    for (const [exitCode, timedOut] of [
      [1, false],
      [null, false],
      [0, true],
    ] as const) {
      await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, exitCode, timedOut);
      await verifyAndReportWrites([], "echo 'hi' > f.txt && echo 'bye' > f.txt", "bash", testContext.context, exitCode, timedOut);
    }

    expect(testContext.fileWrites).toEqual([]);
    expect(getShellWriteMissCount()).toBe(0);
    expect(warnSpy).not.toHaveBeenCalled();
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("tolerates CRLF and one leading BOM (dropped by the text reader) and rejects a double BOM", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\r\n");
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);

    await writeFile(resolved.path, "\uFEFFnew\r\n");
    await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, 0, false);

    expect(testContext.fileWrites).toEqual([
      { path: resolved.path, before: "old\r\n", after: "new\r\n" },
    ]);
    expect(getShellWriteMissCount()).toBe(0);

    await writeFile(resolved.path, "\uFEFF\uFEFFnew\r\n");
    await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, 0, false);
    expect(testContext.fileWrites).toHaveLength(1);
    expect(getShellWriteMissCount()).toBe(1);
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("counts a mismatch miss without reporting when on-disk after differs from predicted content", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    await writeFile(resolved.path, "different\n");

    await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, 0, false);

    expect(testContext.fileWrites).toEqual([]);
    expect(getShellWriteMissCount()).toBe(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith("[metrics] shell_write_miss", {
      count: 1,
      dialect: "bash",
      reason: "mismatch",
    });
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("counts an unreadable miss without reporting when after is binary or UTF-16", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    await writeFile(resolved.path, Buffer.from("\uFEFFnew\r\n", "utf16le"));

    await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, 0, false);

    expect(testContext.fileWrites).toEqual([]);
    expect(getShellWriteMissCount()).toBe(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith("[metrics] shell_write_miss", {
      count: 1,
      dialect: "bash",
      reason: "unreadable",
    });
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("reports a matching file write with before and after and no miss increment", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\n");
    const pending = await snapshotBeforeWrites("echo 'new' > out.txt", "bash", testContext.context);
    await writeFile(resolved.path, "new\n");

    await verifyAndReportWrites(pending, "echo 'new' > out.txt", "bash", testContext.context, 0, false);

    expect(testContext.fileWrites).toEqual([
      { path: resolved.path, before: "old\n", after: "new\n" },
    ]);
    expect(getShellWriteMissCount()).toBe(0);
    expect(warnSpy).not.toHaveBeenCalled();
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("warns once per miss with count, dialect, and reason without logging command text or file content", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    const command = "echo 'SECRET_CONTENT_TOKEN' > out.txt";
    const pending = await snapshotBeforeWrites(command, "bash", testContext.context);
    await writeFile(resolved.path, "SECRET_DISK_TOKEN\n");

    await verifyAndReportWrites(pending, command, "bash", testContext.context, 0, false);
    await verifyAndReportWrites(
      [],
      "echo 'SECRET_CMD_TOKEN' > out.txt && echo 'b' > out.txt",
      "bash",
      testContext.context,
      0,
      false,
    );

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0]).toEqual([
      "[metrics] shell_write_miss",
      { count: 1, dialect: "bash", reason: "mismatch" },
    ]);
    expect(warnSpy.mock.calls[1]).toEqual([
      "[metrics] shell_write_miss",
      { count: 2, dialect: "bash", reason: "unsupported" },
    ]);
    const serialized = JSON.stringify(warnSpy.mock.calls);
    expect(serialized).not.toContain("SECRET_CONTENT_TOKEN");
    expect(serialized).not.toContain("SECRET_DISK_TOKEN");
    expect(serialized).not.toContain("SECRET_CMD_TOKEN");
    expect(serialized).not.toContain("out.txt");
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});
