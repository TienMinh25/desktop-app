import { canCreateFileSymlink } from "../../helpers/file-symlink";
import { expect, it } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../../../src/harness/agent/tool-registry";
import { applyPatchTool } from "../../../src/harness/tools/apply-patch-tool";
import { createToolTestContext } from "./tool-test-context";

it("validates and applies OpenCode update patches within the selected workspace", async () => {
  const testContext = await createToolTestContext();
  try {
    const target = join(testContext.context.workspacePath, "hello.txt");
    await writeFile(target, "old\n");
    const patchText = "*** Begin Patch\n*** Update File: hello.txt\n@@\n-old\n+new\n*** End Patch";
    const prepared = await applyPatchTool.prepare!({ patchText }, testContext.context);
    expect(prepared.permissionRequests[0]?.tool).toBe("apply_patch");
    await applyPatchTool.execute({ patchText }, testContext.context, prepared.data);
    expect(await readFile(target, "utf8")).toBe("new\n");
  } finally {
    await testContext.cleanup();
  }
});

it("rejects patches with traversal paths before applying them", async () => {
  const testContext = await createToolTestContext();
  try {
    const patchText =
      "*** Begin Patch\n*** Update File: ../outside.txt\n@@\n-old\n+new\n*** End Patch";
    await expect(applyPatchTool.prepare!({ patchText }, testContext.context)).rejects.toThrow(
      "Patch path escapes workspace",
    );
  } finally {
    await testContext.cleanup();
  }
});

it("applies add and delete operations in one patch without relying on a Git executable", async () => {
  const testContext = await createToolTestContext();
  try {
    const removedPath = join(testContext.context.workspacePath, "remove.txt");
    await writeFile(removedPath, "remove me\n");
    const patch = [
      "*** Begin Patch",
      "*** Add File: new.txt",
      "+created",
      "*** Delete File: remove.txt",
      "*** End Patch",
    ].join("\n");
    const originalPath = process.env.PATH;
    process.env.PATH = "";
    try {
      await testContext.context.environment.applyPatch(patch);
    } finally {
      process.env.PATH = originalPath;
    }
    expect(await readFile(join(testContext.context.workspacePath, "new.txt"), "utf8")).toBe(
      "created\n",
    );
    await expect(readFile(removedPath, "utf8")).rejects.toThrow();
  } finally {
    await testContext.cleanup();
  }
});

it.skipIf(!canCreateFileSymlink())("rejects patch targets that are symbolic links", async () => {
  const testContext = await createToolTestContext();
  try {
    const target = join(testContext.context.workspacePath, "real.txt");
    await writeFile(target, "old\n");
    await symlink(target, join(testContext.context.workspacePath, "link.txt"));
    const patch = "*** Begin Patch\n*** Update File: link.txt\n@@\n-old\n+new\n*** End Patch";
    await expect(testContext.context.environment.applyPatch(patch)).rejects.toThrow(
      "symbolic link",
    );
    expect(await readFile(target, "utf8")).toBe("old\n");
  } finally {
    await testContext.cleanup();
  }
});

it("rejects a patch path resolving outside the workspace before approval", async () => {
  const testContext = await createToolTestContext();
  const outsideRoot = await mkdtemp(join(tmpdir(), "harness-patch-outside-"));
  try {
    await writeFile(join(outsideRoot, "outside.txt"), "old\n");
    await symlink(
      outsideRoot,
      join(testContext.context.workspacePath, "external"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const patchText =
      "*** Begin Patch\n*** Update File: external/outside.txt\n@@\n-old\n+new\n*** End Patch";
    await expect(applyPatchTool.prepare!({ patchText }, testContext.context)).rejects.toThrow(
      "Patch path escapes workspace",
    );
  } finally {
    await testContext.cleanup();
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

it("moves a file and applies multi-line context edits", async () => {
  const testContext = await createToolTestContext();
  try {
    await writeFile(join(testContext.context.workspacePath, "before.txt"), "first\nkeep\nlast\n");
    const patchText = [
      "*** Begin Patch",
      "*** Update File: before.txt",
      "*** Move to: nested/after.md",
      "@@",
      " first",
      " keep",
      "-last",
      "+changed",
      "*** End Patch",
    ].join("\n");
    const prepared = await applyPatchTool.prepare!({ patchText }, testContext.context);
    await applyPatchTool.execute({ patchText }, testContext.context, prepared.data);
    expect(await readFile(join(testContext.context.workspacePath, "nested/after.md"), "utf8")).toBe(
      "first\nkeep\nchanged\n",
    );
    await expect(
      readFile(join(testContext.context.workspacePath, "before.txt"), "utf8"),
    ).rejects.toThrow();
  } finally {
    await testContext.cleanup();
  }
});

it("uses an end-of-file anchor to update the final matching hunk", async () => {
  const testContext = await createToolTestContext();
  try {
    const path = join(testContext.context.workspacePath, "repeated.txt");
    await writeFile(path, "marker\nend\nmiddle\nmarker\nend");
    const patchText = [
      "*** Begin Patch",
      "*** Update File: repeated.txt",
      "@@",
      "-marker",
      "-end",
      "+marker-changed",
      "+end",
      "*** End of File",
      "*** End Patch",
    ].join("\n");
    await testContext.context.environment.applyPatch(patchText);
    expect(await readFile(path, "utf8")).toBe("marker\nend\nmiddle\nmarker-changed\nend");
  } finally {
    await testContext.cleanup();
  }
});

it("accepts patch text larger than 1 MB", async () => {
  const testContext = await createToolTestContext();
  try {
    const path = join(testContext.context.workspacePath, "large.txt");
    const oldText = "x".repeat(1_000_010);
    await writeFile(path, oldText);
    const patchText = `*** Begin Patch\n*** Update File: large.txt\n@@\n-${oldText}\n+changed\n*** End Patch`;
    const prepared = await applyPatchTool.prepare!({ patchText }, testContext.context);
    await applyPatchTool.execute({ patchText }, testContext.context, prepared.data);
    expect(await readFile(path, "utf8")).toBe("changed");
  } finally {
    await testContext.cleanup();
  }
});

it("applies an external patch after authorizing each affected absolute path", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "patch-external-"));
  const canonicalExternal = realpathSync(external);
  try {
    const inside = join(testContext.context.workspacePath, "inside.txt");
    const outside = join(external, "outside.txt");
    await writeFile(inside, "old\n");
    await writeFile(outside, "old\n");
    const patchText = `*** Begin Patch\n*** Update File: inside.txt\n@@\n-old\n+new\n*** Update File: ${outside}\n@@\n-old\n+new\n*** End Patch`;
    const registry = new ToolRegistry();
    registry.register(applyPatchTool);
    await registry.execute(
      "apply_patch",
      JSON.stringify({ patchText }),
      testContext.context,
      "call",
    );
    expect(await readFile(inside, "utf8")).toBe("new\n");
    expect(await readFile(outside, "utf8")).toBe("new\n");
    expect(testContext.permissionRequirements).toContainEqual(
      expect.objectContaining({ resource: join(canonicalExternal, "outside.txt"), outsideWorkspace: true }),
    );
    expect(testContext.permissionRequirements).toContainEqual(
      expect.objectContaining({ resource: realpathSync(inside), outsideWorkspace: false }),
    );
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});

it("does not modify any patch file when one affected path is denied", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "patch-denied-"));
  try {
    const inside = join(testContext.context.workspacePath, "inside.txt");
    const outside = join(external, "outside.txt");
    await writeFile(inside, "old\n");
    await writeFile(outside, "old\n");
    const patchText = `*** Begin Patch\n*** Update File: inside.txt\n@@\n-old\n+new\n*** Update File: ${outside}\n@@\n-old\n+new\n*** End Patch`;
    const registry = new ToolRegistry();
    registry.register(applyPatchTool);
    testContext.context.requirePermission = async (request) => {
      if (request.outsideWorkspace) throw new Error("permission refused by test");
    };
    await expect(
      registry.execute("apply_patch", JSON.stringify({ patchText }), testContext.context, "call"),
    ).rejects.toThrow("permission refused by test");
    expect(await readFile(inside, "utf8")).toBe("old\n");
    expect(await readFile(outside, "utf8")).toBe("old\n");
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});

it("authorizes both source and destination before moving a file outside the workspace", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "patch-move-"));
  const canonicalExternal = realpathSync(external);
  try {
    const source = join(testContext.context.workspacePath, "source.txt");
    const destination = join(external, "destination.txt");
    await writeFile(source, "before\n");
    const patchText = `*** Begin Patch\n*** Update File: source.txt\n*** Move to: ${destination}\n@@\n-before\n+after\n*** End Patch`;
    const registry = new ToolRegistry();
    registry.register(applyPatchTool);
    testContext.context.requirePermission = async (request) => {
      if (request.resource === join(canonicalExternal, "destination.txt")) throw new Error("destination denied");
    };
    await expect(
      registry.execute("apply_patch", JSON.stringify({ patchText }), testContext.context, "call"),
    ).rejects.toThrow("destination denied");
    expect(await readFile(source, "utf8")).toBe("before\n");
    await expect(readFile(destination, "utf8")).rejects.toThrow();
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});

it("rejects duplicate operations on the same canonical file before modifying it", async () => {
  const testContext = await createToolTestContext();
  try {
    const target = join(testContext.context.workspacePath, "same.txt");
    await writeFile(target, "old\n");
    const patchText = `*** Begin Patch\n*** Update File: same.txt\n@@\n-old\n+first\n*** Update File: ${target}\n@@\n-old\n+second\n*** End Patch`;
    const registry = new ToolRegistry();
    registry.register(applyPatchTool);
    await expect(
      registry.execute("apply_patch", JSON.stringify({ patchText }), testContext.context, "call"),
    ).rejects.toThrow("conflicting");
    expect(await readFile(target, "utf8")).toBe("old\n");
  } finally {
    await testContext.cleanup();
  }
});

it("moves and updates a file to an authorized external destination", async () => {
  const testContext = await createToolTestContext();
  const external = await mkdtemp(join(tmpdir(), "patch-move-allowed-"));
  const canonicalExternal = realpathSync(external);
  try {
    const source = join(testContext.context.workspacePath, "source.txt");
    const destination = join(external, "destination.txt");
    await writeFile(source, "before\n");
    const patchText = `*** Begin Patch\n*** Update File: source.txt\n*** Move to: ${destination}\n@@\n-before\n+after\n*** End Patch`;
    const registry = new ToolRegistry();
    registry.register(applyPatchTool);
    await registry.execute(
      "apply_patch",
      JSON.stringify({ patchText }),
      testContext.context,
      "call",
    );
    expect(await readFile(destination, "utf8")).toBe("after\n");
    await expect(readFile(source, "utf8")).rejects.toThrow();
    expect(testContext.permissionRequirements).toContainEqual(
      expect.objectContaining({ resource: join(canonicalExternal, "destination.txt"), outsideWorkspace: true }),
    );
  } finally {
    await testContext.cleanup();
    await rm(external, { recursive: true, force: true });
  }
});


it("apply_patch reports add, update and move but not delete", async () => {
  const t = await createToolTestContext()
  try {
    const root = (await t.context.environment.resolvePath(".", false)).path
    await writeFile(join(root, "update.txt"), "old\n")
    await writeFile(join(root, "move.txt"), "source\n")
    await writeFile(join(root, "delete.txt"), "deleted\n")
    const patchText = [
      "*** Begin Patch",
      "*** Add File: added.txt", "+added",
      "*** Update File: update.txt", "@@", "-old", "+new",
      "*** Update File: move.txt", "*** Move to: moved.txt", "@@", "-source", "+moved",
      "*** Delete File: delete.txt",
      "*** End Patch",
    ].join("\n")
    const prepared = await applyPatchTool.prepare!({ patchText }, t.context)
    await applyPatchTool.execute({ patchText }, t.context, prepared.data)
    expect(t.fileWrites).toEqual([
      { path: join(root, "added.txt"), before: "", after: "added\n" },
      { path: join(root, "update.txt"), before: "old\n", after: "new\n" },
      { path: join(root, "moved.txt"), sourcePath: join(root, "move.txt"), before: "source\n", after: "moved\n" },
    ])
  } finally { await t.cleanup() }
})

it("apply_patch retains the first report when a later write fails", async () => {
  const t = await createToolTestContext()
  try {
    const patchText = "*** Begin Patch\n*** Add File: first.txt\n+first\n*** Add File: second.txt\n+second\n*** End Patch"
    const prepared = await applyPatchTool.prepare!({ patchText }, t.context)
    const write = t.context.environment.writeTextFile.bind(t.context.environment)
    t.context.environment.writeTextFile = async (path, content) => {
      if (path.endsWith("/second.txt")) throw new Error("write denied")
      await write(path, content)
    }
    await expect(applyPatchTool.execute({ patchText }, t.context, prepared.data)).rejects.toThrow("write denied")
    expect(t.fileWrites).toEqual([{ path: expect.stringContaining("/first.txt"), before: "", after: "first\n" }])
  } finally { await t.cleanup() }
})

it("apply_patch tolerates a throwing reporter and omits oversized move content", async () => {
  const t = await createToolTestContext()
  try {
    const root = (await t.context.environment.resolvePath(".", false)).path
    await writeFile(join(root, "large.txt"), "é".repeat(524_289))
    const patchText = "*** Begin Patch\n*** Update File: large.txt\n*** Move to: moved.txt\n@@\n-" + "é".repeat(524_289) + "\n+small\n*** End Patch"
    const prepared = await applyPatchTool.prepare!({ patchText }, t.context)
    await applyPatchTool.execute({ patchText }, t.context, prepared.data)
    expect(t.fileWrites).toEqual([{ path: join(root, "moved.txt"), sourcePath: join(root, "large.txt"), tooLarge: true }])
    t.context.reportFileWritten = () => { throw new Error("boom") }
    const next = "*** Begin Patch\n*** Add File: ok.txt\n+ok\n*** End Patch"
    await expect(applyPatchTool.execute({ patchText: next }, t.context, (await applyPatchTool.prepare!({ patchText: next }, t.context)).data)).resolves.toContain("Patch applied")
  } finally { await t.cleanup() }
})
