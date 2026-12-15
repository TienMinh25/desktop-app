import { METRIC_FILE_MAX_BYTES } from "../../contracts/metric-events"
import type { FileWrite, ToolContext } from "../agent/tool-registry"
import type { PermissionRequirement } from "../permissions/permission-manager"

export function objectArgs(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Tool arguments must be an object")
  return value as Record<string, unknown>
}

export function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || !value) throw new Error(`${key} must be a non-empty string`)
  return value
}

export function permissionRequest(tool: string, action: string, resource: string, insideWorkspace: boolean, sensitive = false, reasonOverride?: string): PermissionRequirement {
  return { tool, action, resource, outsideWorkspace: !insideWorkspace, sensitive, reason: reasonOverride ?? (sensitive ? "This resource may contain credentials or private configuration." : insideWorkspace ? `The ${tool} tool will ${action} this workspace resource.` : "This resource is outside the selected workspace.") }
}

export function definition(name: string, description: string, properties: Record<string, unknown>, required: string[]) {
  return { type: "function" as const, name, description, parameters: { type: "object", properties, required, additionalProperties: false }, strict: false }
}

export function reportSafely(context: ToolContext, change: FileWrite): void {
  try {
    const tooLarge = change.tooLarge
      || (change.before !== undefined && Buffer.byteLength(change.before, "utf8") > METRIC_FILE_MAX_BYTES)
      || (change.after !== undefined && Buffer.byteLength(change.after, "utf8") > METRIC_FILE_MAX_BYTES)
    context.reportFileWritten?.(tooLarge
      ? { path: change.path, ...(change.sourcePath ? { sourcePath: change.sourcePath } : {}), tooLarge: true }
      : change)
  } catch {
    return
  }
}
