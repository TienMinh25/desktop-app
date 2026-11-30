import type { HarnessTool } from "../agent/tool-registry";
import type { FileListResult, ResolvedPath } from "../execution/execution-environment";
import { isSensitiveResource } from "../permissions/sensitive-resource";
import { definition, objectArgs, permissionRequest, stringArg } from "./tool-utils";

export const grepTool: HarnessTool = {
  definition: definition(
    "grep",
    "Search UTF-8 file contents using a ripgrep regular expression. Use glob to restrict filenames. Searches the workspace by default; path selects another directory, including outside the workspace. Relative paths are resolved from the workspace. Results may be truncated. Access may require permission depending on policy.",
    {
      pattern: { type: "string", description: "Ripgrep regular expression to match file contents" },
      path: {
        type: "string",
        description: "Optional search directory, relative to the workspace or absolute",
      },
      glob: {
        type: "string",
        description: "Optional glob filter for file paths; defaults to **/*",
      },
      caseSensitive: { type: "boolean", description: "Match case exactly; defaults to false" },
    },
    ["pattern"],
  ),
  async permissionRequests(value) {
    const pattern = stringArg(objectArgs(value), "pattern");
    if (pattern.length > 500) throw new Error("Search pattern is limited to 500 characters");
    return [permissionRequest("grep", "search files for", pattern, true)];
  },
  async prepare(value, context) {
    const args = objectArgs(value),
      pattern = stringArg(args, "pattern");
    if (pattern.length > 500) throw new Error("Search pattern is limited to 500 characters");
    const filePattern = typeof args.glob === "string" ? args.glob : "**/*";
    if (filePattern.length > 1_000) throw new Error("Glob pattern is limited to 1,000 characters");
    if (filePattern.replaceAll("\\", "/").split("/").includes(".."))
      throw new Error("Glob patterns must stay inside the workspace");
    if (args.caseSensitive !== undefined && typeof args.caseSensitive !== "boolean")
      throw new Error("caseSensitive must be a boolean");
    const root = await context.environment.resolvePath(
      args.path === undefined ? "." : stringArg(args, "path"),
    );
    if (!root.insideWorkspace || isSensitiveResource(root.path))
      await context.requirePermission(
        permissionRequest(
          "grep",
          "search directory",
          root.path,
          root.insideWorkspace,
          isSensitiveResource(root.path),
        ),
      );
    const files = await context.environment.listFiles(filePattern, 20_000, root.path);
    const permissionRequests = [];
    const sensitivePaths = files.files
      .filter((file) => isSensitiveResource(file.absolutePath))
      .map((file) => file.absolutePath);
    if (sensitivePaths.length)
      permissionRequests.push(
        permissionRequest(
          "grep",
          "search potentially sensitive files",
          sensitivePaths.join(", "),
          true,
          true,
        ),
      );
    if (files.truncated)
      permissionRequests.push(
        permissionRequest(
          "grep",
          "search the workspace because sensitive-file preflight reached its limit",
          root.path,
          root.insideWorkspace,
          true,
        ),
      );
    return { permissionRequests, data: { files, root } };
  },
  async execute(value, context, prepared) {
    const args = objectArgs(value),
      pattern = stringArg(args, "pattern");
    const filePattern = typeof args.glob === "string" ? args.glob : "**/*";
    const data = prepared as { files: FileListResult; root: ResolvedPath } | FileListResult;
    const files = "root" in data ? data.files : data;
    const root = "root" in data ? data.root.path : context.workspacePath;
    const candidatePaths = files.truncated
      ? undefined
      : files.files.map((file) => file.relativePath);
    const result = await context.environment.searchText(
      pattern,
      filePattern,
      500,
      args.caseSensitive === true,
      candidatePaths,
      root,
    );
    const output = result.matches.map(
      (match) => `${match.path}:${match.line}: ${match.text.slice(0, 1000)}`,
    );
    const prefix = args.path === undefined ? "" : `Search root: ${root}\n`;
    return `${prefix}${output.length ? output.join("\n") : "No matches"}${files.truncated || result.truncated ? "\n[search was capped by workspace limits]" : ""}`;
  },
};
