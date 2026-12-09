import { expect, it } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSkillTool } from "../../../src/harness/tools/skill-tool"
import { createToolTestContext } from "./tool-test-context"

it("lists and loads skills from the account's skills directory only", async () => {
  const testContext = await createToolTestContext()
  const accountDir = await mkdtemp(join(tmpdir(), "ccodex-account-"))
  const otherAccountDir = await mkdtemp(join(tmpdir(), "ccodex-account-"))
  try {
    const skillTool = createSkillTool(accountDir)
    const skillDirectory = join(accountDir, "skills", "review")
    await mkdir(skillDirectory, { recursive: true })
    await writeFile(join(skillDirectory, "SKILL.md"), "Review code carefully.")
    const listArgs = { operation: "list" }
    const listPreparation = await skillTool.prepare!(listArgs, testContext.context)
    expect(await skillTool.execute(listArgs, testContext.context, listPreparation.data)).toContain("review")
    const loadArgs = { operation: "load", name: "review" }
    const permission = await skillTool.permissionRequests!(loadArgs, testContext.context)
    const prepared = await skillTool.prepare!(loadArgs, testContext.context)
    expect(permission[0]).toMatchObject({ tool: "skill", sensitive: true })
    expect(await skillTool.execute(loadArgs, testContext.context, prepared.data)).toContain("Review code carefully.")

    await expect(createSkillTool(otherAccountDir).prepare!(loadArgs, testContext.context)).rejects.toThrow("Skill not found")
  } finally {
    await rm(accountDir, { recursive: true, force: true })
    await rm(otherAccountDir, { recursive: true, force: true })
    await testContext.cleanup()
  }
})

it("rejects invalid operations and reports missing skills", async () => {
  const testContext = await createToolTestContext()
  const accountDir = await mkdtemp(join(tmpdir(), "ccodex-account-"))
  try {
    const skillTool = createSkillTool(accountDir)
    await expect(skillTool.prepare!({ operation: "remove" }, testContext.context)).rejects.toThrow("operation must be list or load")
    await expect(skillTool.prepare!({ operation: "load", name: "missing" }, testContext.context)).rejects.toThrow("Skill not found")
  } finally {
    await rm(accountDir, { recursive: true, force: true })
    await testContext.cleanup()
  }
})
