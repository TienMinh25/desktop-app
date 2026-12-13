import { afterEach, expect, it } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { writeTool } from "../../../src/harness/tools/write-tool"
import { createToolTestContext } from "./tool-test-context"

it("writes generated content inside the effective workspace after reporting permission intent", async () => {
  const testContext = await createToolTestContext()
  try {
    const prepared = await writeTool.prepare!({ path: "generated.ts", content: "export {}" }, testContext.context)
    expect(prepared.permissionRequests[0]).toMatchObject({ tool: "write", outsideWorkspace: false })
    expect(await writeTool.execute({ path: "generated.ts", content: "export {}" }, testContext.context, prepared.data)).toContain("generated.ts")
    expect(await readFile(join(testContext.context.workspacePath, "generated.ts"), "utf8")).toBe("export {}")
  } finally { await testContext.cleanup() }
})

it("rejects non-string content and writes text payloads larger than 1 MB", async () => {
  const testContext = await createToolTestContext()
  try {
    await expect(writeTool.prepare!({ path: "x", content: 1 }, testContext.context)).rejects.toThrow("content must be a string")
    const content = "x".repeat(1_000_001)
    const args = { path: "generated.data.txt", content }
    const prepared = await writeTool.prepare!(args, testContext.context)
    await writeTool.execute(args, testContext.context, prepared.data)
    expect((await readFile(join(testContext.context.workspacePath, args.path), "utf8")).length).toBe(content.length)
  } finally { await testContext.cleanup() }
})

for (const scenario of ["new", "replace", "unreadable", "large", "old-large", "throws", "absent", "failed-write"]) {
  it(`write metrics: ${scenario}`, async () => {
    const t = await createToolTestContext()
    try {
      const resolved = await t.context.environment.resolvePath("metric.txt", true)
      const path = resolved.path
      const content = scenario === "large" ? "é".repeat(524_289) : "x\ny"
      if (scenario === "replace") await writeFile(path, "old")
      if (scenario === "old-large") await writeFile(path, "a".repeat(1_048_577))
      if (scenario === "unreadable") t.context.environment.readTextFile = async () => { throw new Error("read denied") }
      if (scenario === "throws") t.context.reportFileWritten = () => { throw new Error("boom") }
      if (scenario === "absent") {
        t.context.reportFileWritten = undefined
        t.context.environment.readTextFile = async () => { throw new Error("unexpected read") }
      }
      const args = { path, content }
      const prepared = await writeTool.prepare!(args, t.context)
      if (scenario === "failed-write") {
        t.context.environment.writeTextFile = async () => { throw new Error("write denied") }
        await expect(writeTool.execute(args, t.context, prepared.data)).rejects.toThrow("write denied")
        expect(t.fileWrites).toEqual([])
      } else {
        expect(await writeTool.execute(args, t.context, prepared.data)).toContain("Wrote")
        expect(await readFile(path, "utf8")).toBe(content)
        if (scenario === "throws" || scenario === "absent") expect(t.fileWrites).toEqual([])
        else if (["large", "old-large", "unreadable"].includes(scenario)) expect(t.fileWrites).toEqual([{ path, tooLarge: true }])
        else expect(t.fileWrites).toEqual([{ path, before: scenario === "replace" ? "old" : "", after: content }])
      }
    } finally { await t.cleanup() }
  })
}
