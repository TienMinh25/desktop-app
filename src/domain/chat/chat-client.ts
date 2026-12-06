import type {
  ChatClientConfig,
  ChatFinishReason,
  ChatModel,
  ChatStreamEvent,
  ResponseOutputItem,
  ResponsesRequest,
} from "./types"
import type { BackendHttpClient } from "../../infrastructure/http/backend-http-client"
import type { Response as HttpResponse } from "undici-types"
import { logger } from "../../infrastructure/logging/logger"
import { adaptRequestToWire, enforceRequestMediaLimits } from "./wire-adapter"
import { RESPONSES_LIMITS } from "./responses-limits"
import { extractSseLines } from "./sse-lines"
import { assembleOutputItems, findPendingItem, type PendingOutputItem } from "./stream-assembler"

const CHAT_STREAM_PATH = "api/v2/chat/responses"

interface SseFrame {
  event: string
  data: string
}

export class ChatClient implements ChatModel {
  constructor(
    private readonly config: ChatClientConfig,
    private readonly http: BackendHttpClient,
  ) {}

  async *stream(
    request: ResponsesRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamEvent> {
    const controller = new AbortController()
    let activeReader: { cancel(reason?: unknown): Promise<void> } | null = null
    const forwardAbort = () => {
      controller.abort(signal?.reason)
      if (activeReader) {
        void activeReader.cancel(signal?.reason).catch(() => {})
      }
    }
    if (signal?.aborted) forwardAbort()
    else signal?.addEventListener("abort", forwardAbort, { once: true })

    try {
      const wireBody = adaptRequestToWire(request, this.config)
      enforceRequestMediaLimits(wireBody.input)
      const serializedBody = JSON.stringify(wireBody)
      const serializedBytes = Buffer.byteLength(serializedBody, "utf8")
      if (serializedBytes >= RESPONSES_LIMITS.serializedRequestBytes) {
        throw new Error("Responses request exceeds the 400 MB serialized payload limit")
      }

      const startedAt = Date.now()
      controller.signal.throwIfAborted()
      const response = await this.http.postSerialized(
        CHAT_STREAM_PATH,
        serializedBody,
        { Accept: "text/event-stream" },
        controller.signal,
      )

      if (!response.ok) {
        const bodyPreview = await readResponsePreview(response, 8000).catch(() => null)
        logger.apiError(
          "POST",
          CHAT_STREAM_PATH,
          `Responses endpoint returned ${response.status}: ${bodyPreview ?? "(response body unavailable)"}`,
          Date.now() - startedAt,
        )
        throw new Error(formatHttpError(response.status, bodyPreview))
      }
      if (!response.body) throw new Error("Responses endpoint returned an empty response body")

      const reader = response.body.getReader()
      activeReader = reader
      const decoder = new TextDecoder()
      let pending = ""
      let frameEvent: string | undefined
      let frameData: string[] = []
      let completed = false

      const itemsByOutputIndex = new Map<number, PendingOutputItem>()
      const outputIndexByItemId = new Map<string, number>()

      try {
        while (!completed) {
          controller.signal.throwIfAborted()
          const { value, done } = await reader.read()
          controller.signal.throwIfAborted()
          pending += decoder.decode(value, { stream: !done })
          const extracted = extractSseLines(pending, done)
          pending = extracted.remainder
          const completedFrames: SseFrame[] = []

          for (const { line } of extracted.lines) {
            if (line === "") {
              if (frameData.length > 0 || frameEvent !== undefined) {
                completedFrames.push({ event: frameEvent ?? "", data: frameData.join("\n") })
              }
              frameEvent = undefined
              frameData = []
              continue
            }

            if (line.startsWith(":")) continue
            if (line.startsWith("event:")) {
              frameEvent = line.slice(6).replace(/^ /, "")
              continue
            }
            if (line.startsWith("data:")) {
              frameData.push(line.slice(5).replace(/^ /, ""))
            }
          }

          if (done && (frameData.length > 0 || frameEvent !== undefined)) {
            completedFrames.push({ event: frameEvent ?? "", data: frameData.join("\n") })
            frameEvent = undefined
            frameData = []
          }

          for (const frame of completedFrames) {
            const dataText = frame.data.trim()
            if (!dataText) {
              if (frame.event) {
                throw new Error(`Invalid Responses stream event: empty payload for ${frame.event}`)
              }
              continue
            }
            if (dataText === "[DONE]") {
              throw new Error("Responses stream ended before response.completed")
            }

            const payload = parseEventPayload(dataText)
            if (!frame.event) {
              throw new Error("Invalid Responses stream event: missing event name")
            }

            switch (frame.event) {
              case "response.created":
                break

              case "response.output_item.added": {
                const outputIndex = requireInteger(payload.output_index, "response.output_item.added.output_index")
                const item = payload.item
                if (!isRecord(item) || typeof item.type !== "string" || typeof item.id !== "string") {
                  throw new Error("Invalid response.output_item.added item shape")
                }
                let entry: PendingOutputItem
                if (item.type === "message") {
                  entry = {
                    kind: "message",
                    outputIndex,
                    id: item.id,
                    textByContentIndex: new Map(),
                    done: false,
                  }
                } else if (item.type === "function_call") {
                  if (typeof item.call_id !== "string" || typeof item.name !== "string") {
                    throw new Error("Invalid function_call item in response.output_item.added")
                  }
                  entry = {
                    kind: "function_call",
                    outputIndex,
                    id: item.id,
                    callId: item.call_id,
                    name: item.name,
                    argumentsText: "",
                    done: false,
                  }
                } else if (item.type === "reasoning") {
                  entry = {
                    kind: "reasoning",
                    outputIndex,
                    id: item.id,
                    textByContentIndex: new Map(),
                    summaryByIndex: new Map(),
                    done: false,
                  }
                } else {
                  entry = {
                    kind: "other",
                    outputIndex,
                    id: item.id,
                    raw: item as ResponseOutputItem,
                    done: false,
                  }
                }
                itemsByOutputIndex.set(outputIndex, entry)
                outputIndexByItemId.set(item.id, outputIndex)
                break
              }

              case "response.output_text.delta": {
                const delta = readOptionalDelta(payload.delta, "response.output_text.delta")
                const contentIndex = readOptionalInteger(payload.content_index, 0, "response.output_text.delta.content_index")
                const entry = findPendingItem(itemsByOutputIndex, outputIndexByItemId, payload.item_id, payload.output_index)
                if (entry?.kind === "message") {
                  entry.textByContentIndex.set(contentIndex, (entry.textByContentIndex.get(contentIndex) ?? "") + delta)
                }
                if (delta.length > 0) {
                  yield { type: "text.delta", text: delta }
                }
                break
              }

              case "response.reasoning_text.delta": {
                const delta = readOptionalDelta(payload.delta, "response.reasoning_text.delta")
                const contentIndex = readOptionalInteger(payload.content_index, 0, "response.reasoning_text.delta.content_index")
                const entry = findPendingItem(itemsByOutputIndex, outputIndexByItemId, payload.item_id, payload.output_index)
                if (entry?.kind === "reasoning") {
                  entry.textByContentIndex.set(contentIndex, (entry.textByContentIndex.get(contentIndex) ?? "") + delta)
                }
                if (delta.length > 0) {
                  yield { type: "reasoning.delta", text: delta }
                }
                break
              }

              case "response.reasoning_summary_text.delta": {
                const delta = readOptionalDelta(payload.delta, "response.reasoning_summary_text.delta")
                const summaryIndex = readOptionalInteger(payload.summary_index, 0, "response.reasoning_summary_text.delta.summary_index")
                const entry = findPendingItem(itemsByOutputIndex, outputIndexByItemId, payload.item_id, payload.output_index)
                if (entry?.kind === "reasoning") {
                  entry.summaryByIndex.set(summaryIndex, (entry.summaryByIndex.get(summaryIndex) ?? "") + delta)
                }
                if (delta.length > 0) {
                  yield { type: "reasoning.delta", text: delta }
                }
                break
              }

              case "response.function_call_arguments.delta": {
                const delta = readOptionalDelta(payload.delta, "response.function_call_arguments.delta")
                const entry = findPendingItem(itemsByOutputIndex, outputIndexByItemId, payload.item_id, payload.output_index)
                if (entry?.kind === "function_call") {
                  entry.argumentsText += delta
                }
                break
              }

              case "response.output_item.done": {
                const outputIndex = requireInteger(payload.output_index, "response.output_item.done.output_index")
                if (isRecord(payload.item) && payload.item.type === "reasoning") {
                  if (typeof payload.item.id !== "string" || !isRecord(payload.item.reasoning)) {
                    throw new Error("Invalid reasoning item in response.output_item.done")
                  }
                  const existing = itemsByOutputIndex.get(outputIndex)
                  if (existing?.kind === "reasoning") {
                    existing.doneItem = payload.item as ResponseOutputItem
                    existing.done = true
                  } else {
                    itemsByOutputIndex.set(outputIndex, {
                      kind: "reasoning",
                      outputIndex,
                      id: payload.item.id,
                      textByContentIndex: new Map(),
                      summaryByIndex: new Map(),
                      doneItem: payload.item as ResponseOutputItem,
                      done: true,
                    })
                    outputIndexByItemId.set(payload.item.id, outputIndex)
                  }
                  break
                }

                const entry = findPendingItem(itemsByOutputIndex, outputIndexByItemId, payload.item_id, outputIndex)
                if (entry) {
                  if (entry.kind === "reasoning" && !entry.doneItem) {
                    throw new Error("Completed reasoning item is missing its replay payload")
                  }
                  entry.done = true
                }
                break
              }

              case "response.completed": {
                const finishReason = payload.finish_reason
                if (finishReason !== "stop" && finishReason !== "tool_calls") {
                  throw new Error("Responses completed event has an invalid finish_reason")
                }
                const items = assembleOutputItems(itemsByOutputIndex)
                yield {
                  type: "response.output-items",
                  items,
                  finishReason: finishReason as ChatFinishReason,
                }
                completed = true
                break
              }

              case "response.failed": {
                const errorMessage =
                  isRecord(payload.error) && typeof payload.error.message === "string" && payload.error.message.length > 0
                    ? payload.error.message
                    : "Responses generation failed"
                throw new Error(errorMessage)
              }

              default:
                break
            }

            if (completed) break
          }

          if (done && !completed) {
            throw new Error("Responses stream ended before response.completed")
          }
        }
      } finally {
        activeReader = null
        await reader.cancel().catch(() => {})
      }

      yield { type: "stream.finished" }
    } finally {
      signal?.removeEventListener("abort", forwardAbort)
    }
  }

  async close(): Promise<void> {
    await this.http.close()
  }
}

function parseEventPayload(data: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch (error) {
    throw new Error(`Invalid Responses stream event: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isRecord(value)) {
    throw new Error("Invalid Responses stream event shape")
  }
  return value
}

function formatHttpError(status: number, bodyPreview: string | null): string {
  if (!bodyPreview) return `Responses endpoint returned ${status}`
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyPreview)
  } catch {
    return `Responses endpoint returned ${status}`
  }
  if (!isRecord(parsed)) return `Responses endpoint returned ${status}`

  const code =
    isRecord(parsed.metadata) && typeof parsed.metadata.code === "string" && parsed.metadata.code.trim().length > 0
      ? parsed.metadata.code.trim()
      : null

  let errorText: string | null = null
  if (typeof parsed.error === "string" && parsed.error.trim().length > 0) {
    errorText = parsed.error.trim()
  } else if (Array.isArray(parsed.error)) {
    const messages = parsed.error
      .filter(isRecord)
      .map((entry) => {
        const message = typeof entry.message === "string" ? entry.message.trim() : ""
        if (!message) return ""
        const field = typeof entry.field === "string" ? entry.field.trim() : ""
        return field ? `${field}: ${message}` : message
      })
      .filter((text) => text.length > 0)
    if (messages.length > 0) errorText = messages.join("; ")
  }

  if (code && errorText) return `Responses endpoint returned ${status} (code ${code}): ${errorText}`
  if (code) return `Responses endpoint returned ${status} (code ${code})`
  if (errorText) return `Responses endpoint returned ${status}: ${errorText}`
  return `Responses endpoint returned ${status}`
}

function requireInteger(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid integer for ${fieldName}`)
  }
  return value
}

function readOptionalInteger(value: unknown, fallback: number, fieldName: string): number {
  if (value === undefined) return fallback
  return requireInteger(value, fieldName)
}

function readOptionalDelta(value: unknown, eventName: string): string {
  if (value === undefined) return ""
  if (typeof value !== "string") {
    throw new Error(`${eventName} has an invalid delta`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readResponsePreview(response: HttpResponse, limit: number): Promise<string> {
  if (!response.body) return "(empty response body)"
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let output = ""
  try {
    while (output.length < limit) {
      const { value, done } = await reader.read()
      if (done) break
      output += decoder.decode(value, { stream: true })
    }
    output += decoder.decode()
    return output.slice(0, limit)
  } finally {
    await reader.cancel().catch(() => {})
  }
}
