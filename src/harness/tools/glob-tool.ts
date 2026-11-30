import type { HarnessTool } from "../agent/tool-registry";
import { isSensitiveResource } from "../permissions/sensitive-resource";
import { definition, objectArgs, permissionRequest, stringArg } from "./tool-utils";

export const globTool: HarnessTool = {
  definition: definition(
    "glob",
    "Find file paths by a ripgrep glob pattern. Searches the selected workspace by default; path selects another directory, including outside the workspace. Relative paths are resolved from the workspace. Results may be truncated and access may require permission.",
    {
      pattern: { type: "string", description: "Ripgrep glob pattern, such as **/*.ts" },
      path: {
        type: "string",
        description: "Optional search directory, relative to the workspace or absolute",
      },
    },
    ["pattern"],
  ),
  async prepare(value, context) {
    const args = objectArgs(value),
      pattern = stringArg(args, "pattern");
    if (pattern.length > 1_000) throw new Error("Glob pattern is limited to 1,000 characters");
    if (pattern.replaceAll("\\", "/").split("/").includes(".."))
      throw new Error("Glob patterns must stay inside the search directory");
    const root = await context.environment.resolvePath(
      args.path === undefined ? "." : stringArg(args, "path"),
    );
    const requests = [permissionRequest("glob", "list matching files for", pattern, true)];
    if (!root.insideWorkspace || isSensitiveResource(root.path))
      requests.push(
        permissionRequest(
          "glob",
          "search directory",
          root.path,
          root.insideWorkspace,
          isSensitiveResource(root.path),
        ),
      );
    return { permissionRequests: requests, data: root };
  },
  async execute(value, context, prepared) {
    const args = objectArgs(value),
      pattern = stringArg(args, "pattern");
    const root = prepared as { path: string } | undefined;
    const result = await context.environment.listFiles(pattern, 500, root?.path);
    const prefix =
      args.path === undefined ? "" : `Search root: ${root?.path ?? context.workspacePath}\n`;
    return `${prefix}${result.files.length ? result.files.map((file) => file.relativePath).join("\n") : "No matches"}${result.truncated ? "\n[search results were capped]" : ""}`;
  },
};
