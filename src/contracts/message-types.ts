export const HARNESS_COMMAND_TYPES = {
  PING: "app.ping",
  CHAT_SUBMIT: "chat.submit",
  CHAT_CANCEL: "chat.cancel",
  SESSION_DELETE: "session.delete",
  PERMISSION_RESPOND: "permission.respond",
  QUESTION_RESPOND: "question.respond",
  LSP_CONFIGURE: "lsp.configure",
  MCP_CONFIGURE: "mcp.configure",
} as const

export const HARNESS_EVENT_TYPES = {
  PONG: "app.pong",
  HARNESS_READY: "harness.ready",
  HARNESS_EXITED: "harness.exited",
  ASSISTANT_DELTA: "assistant.delta",
  CHAT_COMPLETED: "chat.completed",
  CHAT_FAILED: "chat.failed",
  CHAT_QUEUED: "chat.queued",
  CHAT_STARTED: "chat.started",
  CONTEXT_WARNING: "context.warning",
  MCP_WARNING: "mcp.warning",
  PERMISSION_REQUIRED: "permission.required",
  QUESTION_REQUIRED: "question.required",
  TODO_UPDATED: "todo.updated",
  TOOL_STARTED: "tool.started",
  TOOL_COMPLETED: "tool.completed",
  TOOL_FAILED: "tool.failed",
} as const
