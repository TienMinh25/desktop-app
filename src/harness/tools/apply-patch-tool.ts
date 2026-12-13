import { isAbsolute } from "node:path";
import type { HarnessTool } from "../agent/tool-registry";
import { definition, objectArgs, permissionRequest, reportSafely, stringArg } from "./tool-utils";

export const applyPatchTool: HarnessTool = {
  definition: definition(
    "apply_patch",
    "Apply a structured patch to one or more UTF-8 text files, with add, update, delete, and move operations. Paths may be workspace-relative or absolute, including outside the workspace. Permission is evaluated for each affected source and destination before changes begin. For a small replacement in one existing file, edit may be simpler. patchText must start with *** Begin Patch and end with *** End Patch.",
    {
      patchText: {
        type: "string",
        description: "Complete structured patch including Begin Patch and End Patch markers",
      },
    },
    ["patchText"],
  ),
  async prepare(value, context) {
    const patchText = stringArg(objectArgs(value), "patchText");
    const paths = context.environment.validatePatch(patchText);
    const resolvedPaths = await Promise.all(
      paths.map((path) => context.environment.resolvePath(path, true)),
    );
    const normalizedPaths = resolvedPaths.map((resolved) =>
      process.platform === "win32" ? resolved.path.toLowerCase() : resolved.path,
    );
    if (new Set(normalizedPaths).size !== normalizedPaths.length)
      throw new Error("Patch contains conflicting operations for the same path");
    for (let index = 0; index < paths.length; index += 1) {
      if (!isAbsolute(paths[index]!) && !resolvedPaths[index]!.insideWorkspace)
        throw new Error(`Patch path escapes workspace: ${paths[index]}`);
    }
    return {
      permissionRequests: resolvedPaths.map((resolved) =>
        permissionRequest(
          "apply_patch",
          "apply a source patch to",
          resolved.path,
          resolved.insideWorkspace,
        ),
      ),
      data: { patchText, authorizedPaths: resolvedPaths.map((resolved) => resolved.path) },
    };
  },
  execute(_value, context, prepared) {
    const data = prepared as { patchText: string; authorizedPaths: string[] };
    return context.environment.applyPatch(data.patchText, data.authorizedPaths, (change) => reportSafely(context, change))
  },
};
