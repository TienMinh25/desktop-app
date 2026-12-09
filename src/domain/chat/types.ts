export type ChatRole = "system" | "user" | "assistant"

export interface InputTextContent {
  type: "input_text"
  text: string
}

export interface InputImageContent {
  type: "input_image"
  image_url: string
  detail?: "low" | "high" | "auto"
}

export interface InputFileContent {
  type: "input_file"
  filename: string
  file_data: string
  detail?: "low" | "high" | "auto"
}

export type ResponseInputContent = InputTextContent | InputImageContent | InputFileContent

export interface EasyInputMessage {
  type?: "message"
  role: ChatRole
  content: string | ResponseInputContent[]
}

export interface FunctionCallOutputItem {
  type: "function_call_output"
  call_id: string
  output: string | ResponseInputContent[]
}

/** Completed Responses output items are replayed verbatim in later requests. */
export interface ResponseOutputItem {
  type: string
  [key: string]: unknown
}

export interface ResponseFunctionCallItem extends ResponseOutputItem {
  type: "function_call"
  id: string
  call_id: string
  name: string
  arguments: string
}

export type ResponseInputItem = EasyInputMessage | FunctionCallOutputItem | ResponseOutputItem

export interface ChatToolDefinition {
  type: "function"
  name: string
  description: string
  parameters: Record<string, unknown>
  strict?: boolean
}

export interface ResponsesRequest {
  project_id: number
  model?: string
  input: ResponseInputItem[]
  instructions?: string
  max_output_tokens?: number
  tools?: ChatToolDefinition[]
}

export type ChatFinishReason = "stop" | "tool_calls"

// Follows the backend chat SSE contract (backend-chat-prompt response_contract.go): its event names and
// payload fields (delta, finish_reason), not plain OpenAI. chat-client folds output_item.* and
// function_call_arguments.delta into response.completed.output, the items the agent loop replays.
export type ChatStreamEvent =
  | { type: "response.output_text.delta"; delta: string }
  | { type: "response.reasoning_text.delta"; delta: string }
  | { type: "response.reasoning_summary_text.delta"; delta: string }
  | { type: "response.completed"; finish_reason: ChatFinishReason; output: ResponseOutputItem[] }

export interface ChatModel {
  stream(request: ResponsesRequest, signal?: AbortSignal): AsyncIterable<ChatStreamEvent>
  close?(): Promise<void>
}

export interface ChatClientConfig {
  modelId: number
  reasoningEffort?: string
}
