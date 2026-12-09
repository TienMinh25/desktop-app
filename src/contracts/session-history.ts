export type SessionHistoryTurnState = "running" | "completed" | "failed" | "interrupted"

export interface SessionHistoryToolCall {
  callId: string
  name: string
  status: "done" | "error" | "pending"
  detail?: string
  output?: string
}

export interface SessionHistoryMedia {
  kind: "image" | "file"
  name: string
  mime: string
  bytes: number
  sha256?: string
  path?: string
}

export interface SessionHistoryTurn {
  sessionId: string
  requestId: string | null
  userSeq: number | null
  assistantSeq: number | null
  state: SessionHistoryTurnState | null
  workspacePath: string | null
  prompt: string
  userMedia?: SessionHistoryMedia[]
  assistantText: string
  toolCalls: SessionHistoryToolCall[]
  media: SessionHistoryMedia[]
  errorMessage: string | null
  updatedAt: number
}

export type OpenMediaPathResult =
  | { ok: true }
  | { ok: false; error: "missing" | "not-allowed" }
