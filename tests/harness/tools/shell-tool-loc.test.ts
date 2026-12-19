import { beforeEach, expect, it, spyOn } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ToolRegistry } from "../../../src/harness/agent/tool-registry";
import type { CommandResult } from "../../../src/harness/execution/execution-environment";
import { shellTool } from "../../../src/harness/tools/shell-tool";
import { getShellWriteMissCount, resetShellWriteMissCount } from "../../../src/harness/tools/shell-write-report";
import { createToolTestContext } from "./tool-test-context";

function commandResult(overrides: Partial<CommandResult> = {}): CommandResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    outputTruncated: false,
    ...overrides,
  };
}

beforeEach(() => {
  resetShellWriteMissCount();
});

it("reports a literal overwrite through shellTool.execute for the host shell dialect", async () => {
  const testContext = await createToolTestContext();
  try {
    const dialect = testContext.context.environment.shellDialect?.() ?? "unknown";
    if (dialect === "unknown") return;

    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\n");

    const command =
      dialect === "bash" ? "echo 'new' > out.txt" : "Set-Content -Path out.txt -Value 'new'";
    const output = await shellTool.execute({ command }, testContext.context);
    expect(output).toContain("exit=0");

    if (dialect === "bash") {
      expect(testContext.fileWrites).toEqual([
        { path: resolved.path, before: "old\n", after: "new\n" },
      ]);
    } else {
      expect(testContext.fileWrites).toHaveLength(1);
      expect(testContext.fileWrites[0]?.path).toBe(resolved.path);
      expect(testContext.fileWrites[0]?.before).toBe("old\n");
      expect(testContext.fileWrites[0]?.after?.replaceAll("\r\n", "\n")).toBe("new\n");
    }
  } finally {
    await testContext.cleanup();
  }
});

it("isolates pre-command snapshot errors so shellTool.execute still runs and returns normal output", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const environment = testContext.context.environment;
    const markerPath = join(testContext.context.workspacePath, "marker.txt");
    const originalResolve = environment.resolvePath.bind(environment);
    environment.shellDialect = () => "bash";
    let resolvePathCalled = false;
    let runs = 0;
    environment.resolvePath = async (input, allowMissing) => {
      if (input === ".") return originalResolve(input, allowMissing);
      resolvePathCalled = true;
      throw new Error("resolvePath failure");
    };
    environment.runCommand = async () => {
      runs++;
      await writeFile(markerPath, "new\n");
      return commandResult({ stdout: "stdout-token", stderr: "stderr-token" });
    };

    const output = await shellTool.execute({ command: "echo 'new' > marker.txt" }, testContext.context);
    expect(resolvePathCalled).toBe(true);
    expect(runs).toBe(1);
    expect(output).toBe("exit=0\nstdout:\nstdout-token\nstderr:\nstderr-token");
    expect((await readFile(markerPath, "utf8")).trim()).toBe("new");
    expect(testContext.fileWrites).toEqual([]);
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("leaves fileWrites empty when the command exits with a non-zero status", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "new\n");
      return commandResult({ exitCode: 1, stderr: "command failed\n" });
    };

    const output = await shellTool.execute({ command: "echo 'new' > out.txt" }, testContext.context);
    expect(output).toContain("exit=1");
    expect(testContext.fileWrites).toEqual([]);
    expect(getShellWriteMissCount()).toBe(0);
  } finally {
    await testContext.cleanup();
  }
});

it("leaves fileWrites empty for chained commands and content mismatches", async () => {
  const testContext = await createToolTestContext();
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "bye\n");
      return commandResult();
    };

    await shellTool.execute(
      { command: "echo 'hi' > out.txt && echo 'bye' > out.txt" },
      testContext.context,
    );
    expect(testContext.fileWrites).toEqual([]);

    resetShellWriteMissCount();
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "different-from-predicted\n");
      return commandResult();
    };

    await shellTool.execute({ command: "echo 'new' > out.txt" }, testContext.context);
    expect(testContext.fileWrites).toEqual([]);
    expect(getShellWriteMissCount()).toBe(1);
  } finally {
    warnSpy.mockRestore();
    await testContext.cleanup();
  }
});

it("records empty before when the destination file does not exist before the command", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "new\n");
      return commandResult();
    };

    await shellTool.execute({ command: "echo 'new' > out.txt" }, testContext.context);
    expect(testContext.fileWrites).toEqual([
      { path: resolved.path, before: "", after: "new\n" },
    ]);
  } finally {
    await testContext.cleanup();
  }
});

it("attaches the registry callId and emits one report per call via ToolRegistry.execute", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    await writeFile(resolved.path, "old\n");
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "new\n");
      return commandResult();
    };

    const registry = new ToolRegistry();
    registry.register(shellTool);
    const result = await registry.execute(
      "shell",
      JSON.stringify({ command: "echo 'new' > out.txt" }),
      testContext.context,
      "call-shell-1",
    );

    expect(result.type).toBe("function_call_output");
    expect(result.call_id).toBe("call-shell-1");
    expect(result.output).toContain("exit=0");
    expect(testContext.fileWrites).toEqual([
      { path: resolved.path, before: "old\n", after: "new\n", callId: "call-shell-1" },
    ]);
  } finally {
    await testContext.cleanup();
  }
});

it("does not throw when context.reportFileWritten is undefined", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    testContext.context.reportFileWritten = undefined;
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "new\n");
      return commandResult();
    };

    const output = await shellTool.execute({ command: "echo 'new' > out.txt" }, testContext.context);
    expect(output).toContain("exit=0");
  } finally {
    await testContext.cleanup();
  }
});

it("returns normally when context.reportFileWritten throws", async () => {
  const testContext = await createToolTestContext();
  try {
    const resolved = await testContext.context.environment.resolvePath("out.txt", true);
    let reportCalled = false;
    testContext.context.reportFileWritten = () => {
      reportCalled = true;
      throw new Error("report boom");
    };
    testContext.context.environment.shellDialect = () => "bash";
    testContext.context.environment.runCommand = async () => {
      await writeFile(resolved.path, "new\n");
      return commandResult();
    };

    const output = await shellTool.execute({ command: "echo 'new' > out.txt" }, testContext.context);
    expect(reportCalled).toBe(true);
    expect(output).toContain("exit=0");
  } finally {
    await testContext.cleanup();
  }
});
