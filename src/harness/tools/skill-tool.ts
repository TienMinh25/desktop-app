import { lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { HarnessTool } from "../agent/tool-registry";
import { definition, objectArgs, permissionRequest, stringArg } from "./tool-utils";

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Skills live per account in ~/.ccodex/<ldap>/skills/<name>/SKILL.md
async function ensureSkillDirectory(accountDir: string) {
  const directory = join(accountDir, "skills");
  await mkdir(directory, { recursive: true });
  if ((await lstat(accountDir)).isSymbolicLink() || (await lstat(directory)).isSymbolicLink()) {
    throw new Error("The account skills directory must not contain symbolic links");
  }
  return await realpath(directory);
}

async function discoverSkills(accountDir: string) {
  const root = await ensureSkillDirectory(accountDir);
  const skills: Array<{ name: string; path: string }> = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SKILL_NAME.test(entry.name)) continue;
    const path = join(root, entry.name, "SKILL.md");
    try {
      const info = await lstat(path);
      if (!info.isFile()) continue;
      const actual = await realpath(path);
      if (!actual.startsWith(`${root}${sep}`)) continue;
      skills.push({ name: entry.name, path: actual });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return skills.sort((left, right) => left.name.localeCompare(right.name));
}

export function createSkillTool(accountDir: string): HarnessTool {
  return {
    definition: definition(
      "skill",
      "List or load a skill from the signed-in user's ~/.ccodex/<ldap>/skills/<name>/SKILL.md directory. Use list to discover names and load with a name to add instructions to the model context. Both operations are subject to permission policy. Project-local skills are not searched.",
      {
        operation: { type: "string", enum: ["list", "load"] },
        name: { type: "string", description: "Skill folder name, required for load" },
      },
      ["operation"],
    ),
    async permissionRequests(value) {
      const args = objectArgs(value),
        operation = stringArg(args, "operation");
      const root = await ensureSkillDirectory(accountDir);
      if (operation === "list")
        return [permissionRequest("skill", "list skills under", root, false)];
      if (operation === "load") {
        const name = stringArg(args, "name");
        if (!SKILL_NAME.test(name)) throw new Error("Invalid skill name");
        const path = join(root, name, "SKILL.md");
        return [
          permissionRequest(
            "skill",
            "load skill",
            path,
            false,
            true,
            "Skill instructions from ~/.ccodex will be added to the model context; review them before loading.",
          ),
        ];
      }
      throw new Error("operation must be list or load");
    },
    async prepare(value) {
      const args = objectArgs(value),
        operation = stringArg(args, "operation");
      if (operation !== "list" && operation !== "load")
        throw new Error("operation must be list or load");
      if (operation === "list") return { permissionRequests: [] };
      const name = stringArg(args, "name");
      if (!SKILL_NAME.test(name)) throw new Error("Invalid skill name");
      const skill = (await discoverSkills(accountDir)).find((item) => item.name === name);
      if (!skill) throw new Error(`Skill not found in the account skills directory: ${name}`);
      return { permissionRequests: [], data: skill };
    },
    async execute(value, context, prepared) {
      const operation = stringArg(objectArgs(value), "operation");
      if (operation === "list") {
        const skills = await discoverSkills(accountDir);
        return skills.map((item) => item.name).join("\n") || "No skills found in the account skills directory";
      }
      const skill = prepared as { name: string; path: string };
      const content = await context.environment.readTextFile(skill.path, 100_000, false);
      return `Loaded skill ${skill.name} from ${skill.path}\n\n${content}`;
    },
  };
}
