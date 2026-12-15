import type { HarnessTool } from "../agent/tool-registry";
import type { ResolvedPath } from "../execution/execution-environment";
import { definition, objectArgs, permissionRequest, reportSafely, stringArg } from "./tool-utils";

export const editTool: HarnessTool = {
  definition: definition(
    "edit",
    "Make a targeted replacement in an existing UTF-8 text file. The path may be workspace-relative or absolute, including outside the workspace. Read the relevant content first so oldString matches exactly. By default oldString must occur exactly once; set replaceAll only when every occurrence should change. Permission may be requested depending on policy.",
    {
      path: { type: "string", description: "Existing file path, workspace-relative or absolute" },
      oldString: { type: "string", description: "Exact existing text to replace" },
      newString: { type: "string", description: "Replacement text; may be empty" },
      replaceAll: { type: "boolean", description: "Replace every match; defaults to false" },
    },
    ["path", "oldString", "newString"],
  ),
  async prepare(value, context) {
    const args = objectArgs(value),
      target = stringArg(args, "path"),
      oldString = args.oldString;
    if (typeof oldString !== "string" || !oldString) throw new Error("oldString must not be empty");
    if (typeof args.newString !== "string") throw new Error("newString must be a string");
    if (args.replaceAll !== undefined && typeof args.replaceAll !== "boolean")
      throw new Error("replaceAll must be a boolean");
    const resolved = await context.environment.resolvePath(target);
    return {
      permissionRequests: [
        permissionRequest("edit", "edit a file", resolved.path, resolved.insideWorkspace),
      ],
      data: {
        resolved,
        oldString,
        newString: args.newString,
        replaceAll: args.replaceAll === true,
      },
    };
  },
  async execute(_value, context, prepared) {
    const { resolved, oldString, newString, replaceAll } = prepared as {
      resolved: ResolvedPath;
      oldString: string;
      newString: string;
      replaceAll: boolean;
    };
    if (oldString === newString) throw new Error("edit produced no changes");
    const original = await context.environment.readTextFile(
        resolved.path,
        Number.MAX_SAFE_INTEGER,
        resolved.insideWorkspace,
      ),
      first = original.indexOf(oldString);
    if (first < 0) throw new Error("oldString was not found");
    const second = original.indexOf(oldString, first + 1);
    if (!replaceAll && second >= 0)
      throw new Error(
        "oldString matched more than once; provide a unique match or set replaceAll to true",
      );
    const updated = replaceAll
      ? original.split(oldString).join(newString)
      : original.slice(0, first) + newString + original.slice(first + oldString.length);
    if (updated === original) throw new Error("edit produced no changes");
    await context.environment.writeTextFile(resolved.path, updated)
    reportSafely(context, { path: resolved.path, before: original, after: updated })
    return `Edited ${resolved.path}`;
  },
};
