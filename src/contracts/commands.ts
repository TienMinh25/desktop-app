import type { ApprovalMode } from "./permissions"
import { z } from "zod"
import { HARNESS_COMMAND_TYPES } from "./message-types"
import { LspServerConfigSchema } from "./lsp"
import { McpServerConfigSchema } from "./mcp-server-config"

const shortId = z.string().max(199)

export const PingCommandSchema = z.object({ type: z.literal(HARNESS_COMMAND_TYPES.PING), requestId: shortId }).strict()

export const PromptImageAttachmentSchema = z.object({
  name: z.string().min(1).max(255),
  mime: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  dataUrl: z.string().min(1).max(7_000_000).refine((v) => v.startsWith("data:image/"), "Invalid image data URL"),
}).strict()

export const SubmitPromptCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.CHAT_SUBMIT), 
  requestId: shortId, 
  sessionId: shortId,
  prompt: z.string().min(1).max(100_000), 
  model: z.string().min(1).max(199),
  modelId: z.number().int().positive(),
  reasoningEffort: z.string().trim().min(1).optional(),
  workspacePath: z.string().max(3999).optional(),
  goalId: shortId.optional(),
  approvalMode: z.enum(["manual", "auto-safe", "full-access"] satisfies readonly ApprovalMode[]),
  images: z.array(PromptImageAttachmentSchema).max(4).optional(),
}).strict()

export const CancelChatCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.CHAT_CANCEL),
  sessionId: shortId,
}).strict()

export const DeleteSessionCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.SESSION_DELETE),
  sessionId: shortId,
}).strict()

export const PermissionResponseCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.PERMISSION_RESPOND), 
  permissionRequestId: shortId, 
  decision: z.enum(["allow", "deny"]),
}).strict()

export const QuestionResponseCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.QUESTION_RESPOND), 
  questionRequestId: z.string().min(1).max(199),
  answer: z.string().trim().min(1).max(10_000),
}).strict()

export const LspConfigureCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.LSP_CONFIGURE),
  servers: z.array(LspServerConfigSchema).max(64),
}).strict()

export const McpConfigureCommandSchema = z.object({
  type: z.literal(HARNESS_COMMAND_TYPES.MCP_CONFIGURE),
  servers: z.array(McpServerConfigSchema).max(64),
}).strict()

export const HarnessCommandSchema = z.discriminatedUnion("type", [
  PingCommandSchema, SubmitPromptCommandSchema, CancelChatCommandSchema, DeleteSessionCommandSchema, PermissionResponseCommandSchema, QuestionResponseCommandSchema, LspConfigureCommandSchema, McpConfigureCommandSchema,
])

export type PromptImageAttachment = z.infer<typeof PromptImageAttachmentSchema>
export type PingCommand = z.infer<typeof PingCommandSchema>
export type SubmitPromptCommand = z.infer<typeof SubmitPromptCommandSchema>
export type CancelChatCommand = z.infer<typeof CancelChatCommandSchema>
export type DeleteSessionCommand = z.infer<typeof DeleteSessionCommandSchema>
export type PermissionResponseCommand = z.infer<typeof PermissionResponseCommandSchema>
export type QuestionResponseCommand = z.infer<typeof QuestionResponseCommandSchema>
export type LspConfigureCommand = z.infer<typeof LspConfigureCommandSchema>
export type McpConfigureCommand = z.infer<typeof McpConfigureCommandSchema>
export type HarnessCommand = z.infer<typeof HarnessCommandSchema>

