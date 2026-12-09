import type { ChatClientConfig, ChatToolDefinition, ResponseInputItem, ResponsesRequest } from "./types"
import { ALLOWED_IMAGE_MIME_TYPES, RESPONSES_LIMITS } from "./responses-limits"

const ALLOWED_IMAGE_MIMES = new Set<string>(ALLOWED_IMAGE_MIME_TYPES)

interface WireInputTextPart {
  type: "input_text"
  text: string
}

interface WireInputImagePart {
  type: "input_image"
  image_url: string
}

interface WireInputFilePart {
  type: "input_file"
  filename: string
  file_data: string
}

type WireUserContentPart = WireInputTextPart | WireInputImagePart | WireInputFilePart

type WireInputItem =
  | { type: "message"; role: "user"; content: string | WireUserContentPart[] }
  | { type: "message"; role: "assistant"; content: string }
  | { type: "reasoning"; id: string; reasoning: Record<string, unknown> }
  | { type: "function_call"; id: string; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string }

interface WireFunctionTool {
  type: "function"
  name: string
  description?: string
  parameters: Record<string, unknown>
}

interface WireChatRequest {
  project_id: number
  model_id: number
  input: WireInputItem[]
  instructions?: string
  max_output_tokens?: number
  reasoning?: { effort: string }
  tools?: WireFunctionTool[]
}

export function adaptRequestToWire(request: ResponsesRequest, config: ChatClientConfig): WireChatRequest {
  const instructionBlocks: string[] = []
  if (typeof request.instructions === "string" && request.instructions.length > 0) {
    instructionBlocks.push(request.instructions)
  }

  const wireInput: WireInputItem[] = []
  // The backend takes function_call_output.output as a string only, so media a tool returned
  // (read_file on an image or PDF) is sent in a user message after the run of tool outputs.
  // After the run, not between: Anthropic merges it into the tool_result message, and tool_result blocks must come first.
  let toolMedia: WireUserContentPart[] = []
  const flushToolMedia = () => {
    if (toolMedia.length === 0) return
    wireInput.push({ type: "message", role: "user", content: toolMedia })
    toolMedia = []
  }
  for (const item of request.input) {
    const messageItem = asMessageItem(item)
    // System messages move to instructions, so they do not end a run of tool outputs.
    if (messageItem?.role === "system") {
      const text = extractMessageText(messageItem.content)
      if (text.length > 0) instructionBlocks.push(text)
      continue
    }
    if (item.type !== "function_call_output") flushToolMedia()
    if (messageItem) {
      if (messageItem.role === "user") {
        wireInput.push({
          type: "message",
          role: "user",
          content: adaptUserContent(messageItem.content),
        })
        continue
      }
      if (messageItem.role === "assistant") {
        wireInput.push({
          type: "message",
          role: "assistant",
          content: extractMessageText(messageItem.content),
        })
        continue
      }
      throw new Error(`Unsupported message role: ${messageItem.role}`)
    }

    if (item.type === "function_call") {
      if (
        typeof item.id !== "string"
        || typeof item.call_id !== "string"
        || typeof item.name !== "string"
        || typeof item.arguments !== "string"
      ) {
        throw new Error("Invalid function_call input item")
      }
      wireInput.push({
        type: "function_call",
        id: item.id,
        call_id: item.call_id,
        name: item.name,
        arguments: item.arguments,
      })
      continue
    }

    if (item.type === "function_call_output") {
      if (typeof item.call_id !== "string") {
        throw new Error("Invalid function_call_output input item")
      }
      const { text, media } = adaptFunctionCallOutput(item.output)
      wireInput.push({ type: "function_call_output", call_id: item.call_id, output: text })
      if (media.length > 0) toolMedia.push({ type: "input_text", text: `Attachments from tool call ${item.call_id}:` }, ...media)
      continue
    }

    if (item.type === "reasoning") {
      if (typeof item.id === "string" && item.id.length > 0 && isRecord(item.reasoning)) {
        wireInput.push({
          type: "reasoning",
          id: item.id,
          reasoning: item.reasoning,
        })
      }
      continue
    }

    throw new Error(`Unsupported input item type: ${String((item as Record<string, unknown>).type)}`)
  }
  flushToolMedia()

  const wireRequest: WireChatRequest = {
    project_id: request.project_id,
    model_id: config.modelId,
    input: wireInput,
  }

  if (instructionBlocks.length > 0) {
    wireRequest.instructions = instructionBlocks.join("\n\n")
  }
  if (request.max_output_tokens !== undefined) {
    wireRequest.max_output_tokens = request.max_output_tokens
  }
  const effort = config.reasoningEffort?.trim()
  if (effort) {
    wireRequest.reasoning = { effort }
  }
  if (request.tools && request.tools.length > 0) {
    wireRequest.tools = request.tools.map(adaptTool)
  }

  return wireRequest
}

// Drops `strict`: the backend rejects unknown fields (DisallowUnknownFields).
function adaptTool(tool: ChatToolDefinition): WireFunctionTool {
  const adapted: WireFunctionTool = {
    type: "function",
    name: tool.name,
    parameters: tool.parameters,
  }
  if (tool.description) {
    adapted.description = tool.description
  }
  return adapted
}

function adaptUserContent(content: unknown): string | WireUserContentPart[] {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) {
    throw new Error("User message content must be a string or an array of content parts")
  }
  if (content.length === 0) return ""
  return content.map(adaptUserContentPart)
}

function adaptUserContentPart(part: unknown): WireUserContentPart {
  if (!isRecord(part) || typeof part.type !== "string") {
    throw new Error("Invalid user content part")
  }
  switch (part.type) {
    case "input_text":
      if (typeof part.text !== "string") throw new Error("input_text requires text")
      return { type: "input_text", text: part.text }
    case "input_image":
      if (typeof part.image_url !== "string") throw new Error("input_image requires image_url")
      return { type: "input_image", image_url: part.image_url }
    case "input_file":
      if (typeof part.filename !== "string") throw new Error("input_file requires filename")
      if (typeof part.file_data !== "string") throw new Error("input_file requires file_data")
      return { type: "input_file", filename: part.filename, file_data: part.file_data }
    default:
      throw new Error(`Unsupported user content part type: ${part.type}`)
  }
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  const chunks: string[] = []
  for (const part of content) {
    if (!isRecord(part)) continue
    if (typeof part.text === "string") {
      chunks.push(part.text)
    } else if (part.type === "refusal" && typeof part.refusal === "string") {
      chunks.push(part.refusal)
    }
  }
  return chunks.join("")
}

function adaptFunctionCallOutput(output: unknown): { text: string; media: WireUserContentPart[] } {
  if (typeof output === "string") return { text: output, media: [] }
  if (!Array.isArray(output)) return { text: "", media: [] }
  const chunks: string[] = []
  const media: WireUserContentPart[] = []
  for (const part of output) {
    if (!isRecord(part)) continue
    if (typeof part.text === "string") {
      chunks.push(part.text)
    } else if (part.type === "input_file" || part.type === "input_image") {
      const adapted = adaptUserContentPart(part)
      media.push(adapted)
      chunks.push(adapted.type === "input_file" ? `[file ${adapted.filename} attached in the next user message]` : "[image attached in the next user message]")
    }
  }
  return { text: chunks.join("\n"), media }
}

function asMessageItem(item: ResponseInputItem): { role: string; content: unknown } | null {
  if ((item.type === undefined || item.type === "message") && "role" in item && typeof item.role === "string") {
    return { role: item.role, content: "content" in item ? item.content : undefined }
  }
  return null
}

export function enforceRequestMediaLimits(input: WireInputItem[]): void {
  let inputFileBytes = 0
  let inputImagePayloadBytes = 0

  for (const item of input) {
    if (item.type !== "message" || item.role !== "user" || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (part.type === "input_file") {
        validateInputFilename(part.filename)
        const { decodedBytes } = parseBase64DataUrl(part.file_data, "input_file.file_data")
        if (decodedBytes >= RESPONSES_LIMITS.inputFileBytes) {
          throw new Error("File is too large")
        }
        inputFileBytes += decodedBytes
      } else if (part.type === "input_image") {
        const { mime } = parseBase64DataUrl(part.image_url, "input_image.image_url")
        if (!ALLOWED_IMAGE_MIMES.has(mime)) {
          throw new Error(`Unsupported image MIME type: ${mime}`)
        }
        inputImagePayloadBytes += Buffer.byteLength(part.image_url, "utf8")
      }
    }
  }

  if (inputFileBytes >= RESPONSES_LIMITS.inputFilesPerRequestBytes) {
    throw new Error("File is too large")
  }
  if (inputImagePayloadBytes >= RESPONSES_LIMITS.inputImagesPerRequestBytes) {
    throw new Error("File is too large")
  }
}

function validateInputFilename(filename: string): void {
  if (!filename.trim() || filename.includes("/") || filename.includes("\\") || filename === "." || filename === "..") {
    throw new Error("input_file.filename must not contain a path")
  }
}

function parseBase64DataUrl(value: string, fieldName: string): { mime: string; decodedBytes: number } {
  if (!value.startsWith("data:")) {
    throw new Error(`${fieldName} must be a Base64 data URL`)
  }
  const comma = value.indexOf(",")
  if (comma < 0) {
    throw new Error(`${fieldName} must be a Base64 data URL`)
  }
  const header = value.slice(5, comma)
  if (!header.endsWith(";base64")) {
    throw new Error(`${fieldName} must be a Base64 data URL`)
  }
  const mime = header.slice(0, -7).toLowerCase()
  if (!mime || /[; \t\r\n]/.test(mime)) {
    throw new Error(`${fieldName} has an invalid MIME type`)
  }
  const encoded = value.slice(comma + 1)
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error(`${fieldName} contains invalid Base64 data`)
  }
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0
  const decodedBytes = (encoded.length / 4) * 3 - padding
  if (decodedBytes <= 0) {
    throw new Error(`${fieldName} contains empty Base64 data`)
  }
  return { mime, decodedBytes }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
