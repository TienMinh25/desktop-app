import { expect, it } from "bun:test"
import { PromptImageAttachmentSchema } from "../../../src/contracts/commands"
import { HARNESS_COMMAND_TYPES } from "../../../src/contracts/message-types"
import { isHarnessCommand } from "../../../src/contracts/guards"

it("exposes the command discriminants from the shared contract", () => {
  expect(HARNESS_COMMAND_TYPES).toEqual({
    PING: "app.ping",
    CHAT_SUBMIT: "chat.submit",
    CHAT_CANCEL: "chat.cancel",
    SESSION_DELETE: "session.delete",
    PERMISSION_RESPOND: "permission.respond",
    QUESTION_RESPOND: "question.respond",
    LSP_CONFIGURE: "lsp.configure",
    MCP_CONFIGURE: "mcp.configure",
  })
})

it("accepts a chat submit with no selected workspace and a valid approval mode", () => {
  expect(isHarnessCommand({
    type: "chat.submit", modelId: 1,
    requestId: "request-1",
    sessionId: "session-1",
    prompt: "Create a file in my home folder",
    model: "test-model",
    approvalMode: "manual",
  })).toBe(true)
})

it("rejects unknown approval modes at the process boundary", () => {
  expect(isHarnessCommand({
    type: "chat.submit", modelId: 1,
    requestId: "request-1",
    sessionId: "session-1",
    prompt: "hello",
    model: "test-model",
    approvalMode: "automatic",
  })).toBe(false)
})

it("rejects extra properties because IPC objects are strict schemas", () => {
  expect(isHarnessCommand({ type: "app.ping", requestId: "r1", unexpected: true })).toBe(false)
})

it("accepts a typed user-question response and rejects malformed responses", () => {
  expect(isHarnessCommand({ type: "question.respond", questionRequestId: "q1", answer: "Choose option B" })).toBe(true)
  expect(isHarnessCommand({ type: "question.respond", questionRequestId: "", answer: "answer" })).toBe(false)
  expect(isHarnessCommand({ type: "question.respond", questionRequestId: "q1", answer: "x".repeat(10_001) })).toBe(false)
})

it("enforces the 7,000,000-character max on prompt image dataUrl", () => {
  const prefix = "data:image/png;base64,"
  const atLimit = prefix + "A".repeat(7_000_000 - prefix.length)
  const overLimit = prefix + "A".repeat(7_000_001 - prefix.length)
  expect(PromptImageAttachmentSchema.safeParse({ name: "ok.png", mime: "image/png", dataUrl: atLimit }).success).toBe(true)
  expect(PromptImageAttachmentSchema.safeParse({ name: "big.png", mime: "image/png", dataUrl: overLimit }).success).toBe(false)
})
