import { HARNESS_EVENT_TYPES, type HarnessEvent } from "../../contracts/events"
import type { ApprovalMode } from "../../contracts/permissions"
import { isSensitiveResource } from "./sensitive-resource"

export type PermissionDecision = "allow" | "ask" | "deny"

export interface PermissionRequest {
  requestId: string
  sessionId: string
  tool: string
  action: string
  resource: string
  reason: string
  outsideWorkspace?: boolean
  sensitive?: boolean
}

/** Tool-level permission intent before request/session IDs are attached by the runtime. */
export type PermissionRequirement = Omit<PermissionRequest, "requestId" | "sessionId">

interface PendingPermission {
  sessionId: string
  resolve: (allowed: boolean) => void
  reject: (error: Error) => void
}

/** Combines internal allow/ask/deny policy with the user's per-turn approval mode. */
export class PermissionManager {
  private readonly pending = new Map<string, PendingPermission>()
  private readonly defaults: Readonly<Record<string, PermissionDecision>> = {
    read: "allow", write: "ask", edit: "ask", glob: "allow", grep: "allow",
    shell: "ask", apply_patch: "ask", lsp: "ask", webfetch: "ask", todowrite: "allow", skill: "ask", mcp: "ask",
  }

  constructor(private readonly emit: (event: HarnessEvent) => void) {}

  respond(permissionRequestId: string, decision: "allow" | "deny"): void {
    const pending = this.pending.get(permissionRequestId)
    if (!pending) return
    this.pending.delete(permissionRequestId)
    pending.resolve(decision === "allow")
  }

  cancelSession(sessionId: string): void {
    for (const [permissionRequestId, pending] of this.pending) {
      if (pending.sessionId !== sessionId) continue
      this.pending.delete(permissionRequestId)
      pending.reject(new Error("Permission request canceled because its session was stopped"))
    }
  }

  async request(request: PermissionRequest, mode: ApprovalMode): Promise<void> {
    const policyDecision = this.policyDecision(request)
    if (policyDecision === "deny") throw new Error(`Permission denied by policy: ${request.tool}`)

    const requiresUserApproval = mode === "manual"
      || (mode === "auto-safe" && policyDecision === "ask")
    if (!requiresUserApproval) return

    const permissionRequestId = crypto.randomUUID()
    const allowed = await new Promise<boolean>((resolve, reject) => {
      this.pending.set(permissionRequestId, { sessionId: request.sessionId, resolve, reject })
      this.emit({ type: HARNESS_EVENT_TYPES.PERMISSION_REQUIRED, ...request, permissionRequestId })
    })
    if (!allowed) throw new Error(`Permission denied for ${request.tool}: ${request.resource}`)
  }

  private policyDecision(request: PermissionRequest): PermissionDecision {
    let decision = this.defaults[request.tool] ?? "deny"
    if (request.outsideWorkspace || request.sensitive || (request.tool === "read" && isSensitiveResource(request.resource))) decision = "ask"
    return decision
  }
}
