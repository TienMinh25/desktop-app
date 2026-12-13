import { METRIC_FILE_MAX_BYTES } from "../../contracts/metric-events"
import type { HarnessTool } from "../agent/tool-registry";
import type { ResolvedPath } from "../execution/execution-environment";
import { definition, objectArgs, permissionRequest, reportSafely, stringArg } from "./tool-utils";

export const writeTool: HarnessTool = {
  definition: definition(
    "write",
    "Create a UTF-8 text file or replace the entire contents of an existing file. The path may be workspace-relative or absolute, including outside the workspace. Missing parent directories are created as needed. For a targeted change to an existing file, prefer edit. This tool writes text only, not binary. Permission may be requested depending on policy.",
    {
      path: { type: "string", description: "Destination path, workspace-relative or absolute" },
      content: {
        type: "string",
        description: "Complete UTF-8 text to write; replaces the entire file",
      },
    },
    ["path", "content"],
  ),
  async prepare(value, context) {
    const args = objectArgs(value),
      target = stringArg(args, "path");
    if (typeof args.content !== "string") throw new Error("content must be a string");
    const resolved = await context.environment.resolvePath(target, true);
    return {
      permissionRequests: [
        permissionRequest(
          "write",
          "create or replace a file",
          resolved.path,
          resolved.insideWorkspace,
        ),
      ],
      data: resolved,
    };
  },
  async execute(value, context, prepared) {
    const args = objectArgs(value),
      resolved = prepared as ResolvedPath;
    const content = args.content as string;
    let before = ""
    let tooLarge = false
    if (context.reportFileWritten) {
      try {
        before = await context.environment.readTextFile(resolved.path, METRIC_FILE_MAX_BYTES + 1, resolved.insideWorkspace)
      } catch (error) {
        tooLarge = (error as NodeJS.ErrnoException)?.code !== "ENOENT"
      }
    }
    await context.environment.writeTextFile(resolved.path, content)
    reportSafely(context, tooLarge ? { path: resolved.path, tooLarge: true } : { path: resolved.path, before, after: content })
    return `Wrote ${resolved.path} (${Buffer.byteLength(content, "utf8")} bytes)`;
  },
};
