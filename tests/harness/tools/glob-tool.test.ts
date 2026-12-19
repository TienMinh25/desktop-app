import { expect, it } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../../../src/harness/agent/tool-registry";
import { globTool } from "../../../src/harness/tools/glob-tool";
import { createToolTestContext } from "./tool-test-context";

it("lists only workspace-relative paths matching the requested pattern", async () => {
  const testContext = await createToolTestContext();
  try {
    await mkdir(join(testContext.context.workspacePath, "src"));
    await writeFile(join(testContext.context.workspacePath, "src", "main.ts"), "export {}");
    await writeFile(join(testContext.context.workspacePath, "readme.md"), "readme");
    const result = await globTool.execute({ pattern: "**/*.ts" }, testContext.context);
    expect(result).toBe("src/main.ts");
  } finally {
    await testContext.cleanup();
  }
});

it("lists files only and omits directories", async () => {
  const testContext = await createToolTestContext();
  try {
    await mkdir(join(testContext.context.workspacePath, "src", "nested"), { recursive: true });
    await writeFile(
      join(testContext.context.workspacePath, "src", "nested", "main.ts"),
      "export {}",
    );
    const result = await globTool.execute({ pattern: "**/*" }, testContext.context);
    expect(result).not.toContain("src\n");
    expect(result).not.toContain("src/nested\n");
    expect(result).toContain("src/nested/main.ts");
  } finally {
    await testContext.cleanup();
  }
});

it("supports ripgrep brace glob syntax", async () => {
  const testContext = await createToolTestContext();
  try {
    await writeFile(join(testContext.context.workspacePath, "main.ts"), "export {}");
    await writeFile(join(testContext.context.workspacePath, "main.tsx"), "export {}");
    expect(await globTool.execute({ pattern: "*.{ts,tsx}" }, testContext.context)).toContain(
      "main.tsx",
    );
  } finally {
    await testContext.cleanup();
  }
});

it("rejects traversal glob patterns during preparation", async () => {
  const testContext = await createToolTestContext();
  try {
    await expect(globTool.prepare!({ pattern: "../outside" }, testContext.context)).rejects.toThrow(
      "stay inside",
    );
    await expect(
      globTool.prepare!({ pattern: "a".repeat(1_001) }, testContext.context),
    ).rejects.toThrow("1,000 characters");
  } finally {
    await testContext.cleanup();
  }
});

it("searches an external directory only after its path is approved", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "glob-external-"));
  const canonicalExternal = realpathSync(external);
  try {
    await writeFile(join(external, "outside.ts"), "external");
    const registry = new ToolRegistry();
    registry.register(globTool);
    const result = await registry.execute(
      "glob",
      JSON.stringify({ pattern: "**/*.ts", path: external }),
      testContext.context,
      "call",
    );
    expect(result.output).toContain("outside.ts");
    expect(result.output).toContain(external);
    expect(testContext.permissionRequirements).toContainEqual(
      expect.objectContaining({ tool: "glob", resource: canonicalExternal, outsideWorkspace: true }),
    );
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});

it("does not list an external directory when permission is denied", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "glob-denied-"));
  try {
    const registry = new ToolRegistry();
    registry.register(globTool);
    testContext.context.requirePermission = async (request) => {
      if (request.outsideWorkspace) throw new Error("denied");
    };
    await expect(
      registry.execute(
        "glob",
        JSON.stringify({ pattern: "*", path: external }),
        testContext.context,
        "call",
      ),
    ).rejects.toThrow("denied");
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});

it("returns the single file when path points to a file inside the workspace", async () => {
  const testContext = await createToolTestContext();
  try {
    await mkdir(join(testContext.context.workspacePath, "backend"));
    await writeFile(
      join(testContext.context.workspacePath, "backend", "target.txt"),
      "content",
    );
    await writeFile(
      join(testContext.context.workspacePath, "backend", "sibling.txt"),
      "other",
    );
    const registry = new ToolRegistry();
    registry.register(globTool);
    const result = await registry.execute(
      "glob",
      JSON.stringify({ pattern: "**/*", path: "backend/target.txt" }),
      testContext.context,
      "call",
    );
    const canonicalFile = realpathSync(
      join(testContext.context.workspacePath, "backend", "target.txt"),
    );
    expect(result.output).toBe(`Search root: ${canonicalFile}\ntarget.txt`);
  } finally {
    await testContext.cleanup();
  }
});
