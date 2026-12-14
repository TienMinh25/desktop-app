import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fetch as undiciFetch } from "undici"
import type { Response as UndiciResponse } from "undici-types"
import { API_RESPONSE_CODES, parseApiErrorEnvelope } from "../../src/contracts/api-response"
import { AuthCredentialsSchema, AuthSuccessEnvelopeSchema, type AuthTokenPair } from "../../src/contracts/auth"
import type { ModelCatalogEntry } from "../../src/contracts/model-catalog"
import { ChatClient } from "../../src/domain/chat/chat-client"
import { extractSseLines } from "../../src/domain/chat/sse-lines"
import type {
  ChatFinishReason,
  ChatToolDefinition,
  ResponseFunctionCallItem,
  ResponseInputItem,
  ResponseOutputItem,
  ResponsesRequest,
} from "../../src/domain/chat/types"
import { fetchModelCatalog } from "../../src/domain/model-catalog/model-catalog-client"
import { fetchProjects } from "../../src/domain/projects/projects-client"
import { BackendHttpClient, type AuthTokenProvider } from "../../src/infrastructure/http/backend-http-client"
import { getSystemDispatcher } from "../../src/infrastructure/http/system-ca"

export const DEFAULT_CASE_TIMEOUT_MS = 120_000
export const DEFAULT_OUTPUT_PATH = ".agents/tasks/chat-contract-v2/sit-probe-result.json"
export const UNASSIGNED_PROJECT_ID = 2_147_483_647

// Verbatim 1-pixel PNG from .agents/tasks/chat-contract-v2/desktop-chat-api.md ("Đính kèm ảnh và file").
export const ONE_PIXEL_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAD0lEQVR4AQEEAPv/AP8AAAMBAQCNHeWCAAAAAElFTkSuQmCC"

// Verbatim tool definition from .agents/tasks/chat-contract-v2/desktop-chat-api.md section 4.
export const GET_APP_VERSION_TOOL: ChatToolDefinition = {
  type: "function",
  name: "get_app_version",
  description: "Lấy phiên bản ứng dụng theo scope.",
  parameters: {
    type: "object",
    properties: { scope: { type: "string" } },
    required: ["scope"],
    additionalProperties: false,
  },
}

export type ProbeStatus = "PASS" | "FAIL" | "SKIP"

export interface ProbeCaseResult {
  name: string
  status: ProbeStatus
  detail: string
  durationMs: number
  data?: Record<string, unknown>
}

export interface ProbeReport {
  startedAt: string
  finishedAt: string
  backendHost: string
  summary: {
    pass: number
    fail: number
    skip: number
    total: number
  }
  cases: ProbeCaseResult[]
}

export interface ProbeOptions {
  backendHost: string
  username: string
  password: string
  outputPath?: string
  caseTimeoutMs?: number
  unassignedProjectId?: number
  writeLine?: (line: string) => void
}

interface CollectedChatStream {
  textDeltas: string[]
  text: string
  reasoningDeltas: string[]
  reasoningText: string
  outputItems: ResponseOutputItem[]
  finishReason: ChatFinishReason | null
  streamFinished: boolean
}

interface RawChatProbeResponse {
  status: number
  contentType: string
  code: string | null
  error: unknown
  formattedError: string | null
  sseEvents: string[]
  responseFailedMessage: string | null
  finishReason: string | null
  bodyPreview: string
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let output = text
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      output = output.split(secret).join("***")
    }
  }
  output = output.replace(/(Bearer\s+)[^\s"',;]+/gi, "$1***")
  return output
}

export function redactUnknown<T>(value: T, secrets: readonly string[]): T {
  if (typeof value === "string") {
    return redactSecrets(value, secrets) as unknown as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, secrets)) as unknown as T
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value)) {
      const lower = key.toLowerCase()
      if (lower.includes("password") || lower.includes("access_token") || lower.includes("refresh_token")) {
        out[key] = "***"
      } else {
        out[key] = redactUnknown(val, secrets)
      }
    }
    return out as T
  }
  return value
}

export function resolveBackendHostFromEnvFile(envFilePath = ".env"): string {
  if (!existsSync(envFilePath)) return ""
  const content = readFileSync(envFilePath, "utf8")
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const match = /^BACKEND_HOST\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = (match[1] ?? "").trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return value.trim()
  }
  return ""
}

function normalizeOrigin(rawHost: string): string {
  const trimmed = rawHost.trim().replace(/\/+$/, "")
  if (!trimmed) throw new Error("BACKEND_HOST is not configured")
  const url = new URL(trimmed)
  const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost)) {
    throw new Error("BACKEND_HOST must use HTTPS (HTTP is allowed only for localhost)")
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("BACKEND_HOST must contain only the backend origin")
  }
  return url.origin
}

function truncateText(text: string, maxLength = 160): string {
  const compact = text.replace(/\s+/g, " ").trim()
  if (compact.length <= maxLength) return compact
  return `${compact.slice(0, maxLength - 1)}…`
}

function formatError(error: unknown, secrets: readonly string[]): string {
  const raw = error instanceof Error ? error.message : String(error)
  return redactSecrets(raw, secrets)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readJsonOrNull(response: UndiciResponse): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function runWithTimeout<T>(timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(`Case timed out after ${timeoutMs}ms`))
  }, timeoutMs)
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener(
          "abort",
          () => {
            const reason = controller.signal.reason
            reject(reason instanceof Error ? reason : new Error(String(reason ?? "Aborted")))
          },
          { once: true },
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function dispatcherForUrl(url: string): ReturnType<typeof getSystemDispatcher> | undefined {
  return url.startsWith("https:") ? getSystemDispatcher() : undefined
}

async function requestTokenPair(
  backendOrigin: string,
  path: "/auth/login" | "/auth/refresh",
  body: unknown,
  signal: AbortSignal,
): Promise<AuthTokenPair> {
  const url = `${backendOrigin}/api/v2${path}`
  const response = await undiciFetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    signal,
    dispatcher: dispatcherForUrl(url),
  })

  const responseBody = await readJsonOrNull(response)
  if (!response.ok) {
    const apiError = parseApiErrorEnvelope(responseBody)
    const codePart = apiError.code ? ` code=${apiError.code}` : ""
    const msgPart = apiError.message ? `: ${apiError.message}` : ""
    throw new Error(`HTTP ${response.status}${codePart}${msgPart}`)
  }

  const parsed = AuthSuccessEnvelopeSchema.safeParse(responseBody)
  if (!parsed.success) {
    throw new Error(`HTTP ${response.status}: invalid auth response envelope`)
  }
  return parsed.data.data
}

async function collectChatStream(
  client: ChatClient,
  request: ResponsesRequest,
  signal: AbortSignal,
): Promise<CollectedChatStream> {
  const textDeltas: string[] = []
  const reasoningDeltas: string[] = []
  let outputItems: ResponseOutputItem[] = []
  let finishReason: ChatFinishReason | null = null
  let streamFinished = false

  for await (const event of client.stream(request, signal)) {
    switch (event.type) {
      case "text.delta":
        textDeltas.push(event.text)
        break
      case "reasoning.delta":
        reasoningDeltas.push(event.text)
        break
      case "response.output-items":
        outputItems = event.items
        finishReason = event.finishReason
        break
      case "stream.finished":
        streamFinished = true
        break
    }
  }

  return {
    textDeltas,
    text: textDeltas.join(""),
    reasoningDeltas,
    reasoningText: reasoningDeltas.join(""),
    outputItems,
    finishReason,
    streamFinished,
  }
}

function extractAssistantText(stream: CollectedChatStream): string {
  if (stream.text.trim().length > 0) return stream.text
  const parts: string[] = []
  for (const item of stream.outputItems) {
    if (item.type === "message" && typeof item.content === "string") {
      parts.push(item.content)
    }
  }
  return parts.join("")
}

function isFunctionCallItem(item: ResponseOutputItem): item is ResponseFunctionCallItem {
  return (
    item.type === "function_call"
    && typeof item.id === "string"
    && typeof item.call_id === "string"
    && typeof item.name === "string"
    && typeof item.arguments === "string"
  )
}

async function sendRawChatRequest(
  backendOrigin: string,
  accessToken: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<RawChatProbeResponse> {
  const url = `${backendOrigin}/api/v2/chat/responses`
  const response = await undiciFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal,
    dispatcher: dispatcherForUrl(url),
  })

  const contentType = response.headers.get("content-type") ?? ""
  const rawBody = (await response.text()).slice(0, 64_000)

  let code: string | null = null
  let rawError: unknown = null
  let formattedError: string | null = null
  const sseEvents: string[] = []
  let responseFailedMessage: string | null = null
  let finishReason: string | null = null

  if (contentType.toLowerCase().includes("text/event-stream")) {
    const extracted = extractSseLines(rawBody, true)
    let frameEvent: string | undefined
    let frameData: string[] = []

    const flushFrame = () => {
      if (frameEvent === undefined && frameData.length === 0) return
      const eventName = frameEvent ?? ""
      const dataText = frameData.join("\n").trim()
      if (eventName) sseEvents.push(eventName)
      if (dataText) {
        try {
          const parsed = JSON.parse(dataText) as unknown
          if (isRecord(parsed)) {
            if (eventName === "response.failed" && isRecord(parsed.error) && typeof parsed.error.message === "string") {
              responseFailedMessage = parsed.error.message
            }
            if (eventName === "response.completed" && typeof parsed.finish_reason === "string") {
              finishReason = parsed.finish_reason
            }
          }
        } catch {
          // Non-JSON SSE payload; preserve raw preview.
        }
      }
      frameEvent = undefined
      frameData = []
    }

    for (const { line } of extracted.lines) {
      if (line === "") {
        flushFrame()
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
    flushFrame()
  } else {
    try {
      const parsed = JSON.parse(rawBody) as unknown
      const apiError = parseApiErrorEnvelope(parsed)
      code = apiError.code
      formattedError = apiError.message
      if (isRecord(parsed) && "error" in parsed) {
        rawError = parsed.error
      }
    } catch {
      // Non-JSON error body; keep bodyPreview.
    }
  }

  return {
    status: response.status,
    contentType,
    code,
    error: rawError,
    formattedError,
    sseEvents,
    responseFailedMessage,
    finishReason,
    bodyPreview: truncateText(rawBody, 400),
  }
}

export async function runChatContractProbe(options: ProbeOptions): Promise<ProbeReport> {
  const startedAt = new Date().toISOString()
  const caseTimeoutMs = options.caseTimeoutMs ?? DEFAULT_CASE_TIMEOUT_MS
  const unassignedProjectId = options.unassignedProjectId ?? UNASSIGNED_PROJECT_ID
  const writeLine = options.writeLine ?? ((line: string) => console.log(line))

  const secrets: string[] = []
  if (options.password) secrets.push(options.password)

  const prevApiLog = process.env.ENABLE_API_LOG
  const prevIpcLog = process.env.ENABLE_IPC_LOG
  process.env.ENABLE_API_LOG = "false"
  process.env.ENABLE_IPC_LOG = "false"

  const cases: ProbeCaseResult[] = []
  const recordCase = (result: ProbeCaseResult): void => {
    const sanitized: ProbeCaseResult = {
      ...result,
      detail: redactSecrets(result.detail, secrets),
      ...(result.data ? { data: redactUnknown(result.data, secrets) } : {}),
    }
    cases.push(sanitized)
    writeLine(`${sanitized.status} ${sanitized.name} — ${sanitized.detail}`)
  }

  const runCase = async (
    name: string,
    executor: (signal: AbortSignal) => Promise<{ detail: string; data?: Record<string, unknown> }>,
  ): Promise<boolean> => {
    const started = Date.now()
    try {
      const result = await runWithTimeout(caseTimeoutMs, executor)
      recordCase({
        name,
        status: "PASS",
        detail: result.detail,
        durationMs: Date.now() - started,
        data: result.data,
      })
      return true
    } catch (error) {
      recordCase({
        name,
        status: "FAIL",
        detail: formatError(error, secrets),
        durationMs: Date.now() - started,
      })
      return false
    }
  }

  const skipCase = (name: string, reason: string): void => {
    recordCase({ name, status: "SKIP", detail: reason, durationMs: 0 })
  }

  const state: {
    backendOrigin: string
    accessToken: string | null
    refreshToken: string | null
    http: BackendHttpClient | null
    projectId: number | null
    textModel: ModelCatalogEntry | null
    toolCallModel: ModelCatalogEntry | null
    reasoningModel: ModelCatalogEntry | null
    attachmentModel: ModelCatalogEntry | null
  } = {
    backendOrigin: "",
    accessToken: null,
    refreshToken: null,
    http: null,
    projectId: null,
    textModel: null,
    toolCallModel: null,
    reasoningModel: null,
    attachmentModel: null,
  }

  try {
    // 1. login
    await runCase("login", async (signal) => {
      state.backendOrigin = normalizeOrigin(options.backendHost)
      if (!options.username.trim() || !options.password) {
        throw new Error("SIT_USERNAME and SIT_PASSWORD must be set in the environment")
      }
      const credentials = AuthCredentialsSchema.parse({
        username: options.username,
        password: options.password,
      })
      const tokens = await requestTokenPair(state.backendOrigin, "/auth/login", credentials, signal)
      state.accessToken = tokens.access_token
      state.refreshToken = tokens.refresh_token
      secrets.push(tokens.access_token, tokens.refresh_token)

      const tokenProvider: AuthTokenProvider = {
        async getAccessToken(): Promise<string> {
          if (!state.accessToken) throw new Error("No access token available")
          return state.accessToken
        },
        async refreshAccessToken(): Promise<string> {
          if (!state.refreshToken) throw new Error("No refresh token available")
          const refreshed = await requestTokenPair(
            state.backendOrigin,
            "/auth/refresh",
            { refresh_token: state.refreshToken },
            AbortSignal.timeout(15_000),
          )
          state.accessToken = refreshed.access_token
          state.refreshToken = refreshed.refresh_token
          secrets.push(refreshed.access_token, refreshed.refresh_token)
          return refreshed.access_token
        },
        async expireSession(): Promise<void> {
          state.accessToken = null
          state.refreshToken = null
        },
      }
      state.http = new BackendHttpClient(state.backendOrigin, tokenProvider)
      return {
        detail: "token obtained (redacted)",
        data: { tokenObtained: true },
      }
    })

    // 2. projects list
    if (!state.http) {
      skipCase("projects", "skipped because login failed")
    } else {
      const client = state.http
      await runCase("projects", async () => {
        const projects = await fetchProjects(client)
        const first = projects[0]
        if (!first) {
          throw new Error("No assigned active projects returned for user")
        }
        const parsedId = Number(first.id)
        if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
          throw new Error(`Invalid first project id: ${first.id}`)
        }
        state.projectId = parsedId
        return {
          detail: `${projects.length} assigned project(s), using project_id=${parsedId} (${first.key})`,
          data: {
            count: projects.length,
            selectedProject: { id: parsedId, key: first.key, name: first.name },
            projects: projects.map((p) => ({ id: Number(p.id), key: p.key, name: p.name })),
          },
        }
      })
    }

    // 3. model catalog
    if (!state.http) {
      skipCase("model_catalog", "skipped because login failed")
    } else {
      const client = state.http
      await runCase("model_catalog", async () => {
        const models = await fetchModelCatalog(client)
        if (models.length === 0) {
          throw new Error("Model catalog returned 0 enabled models")
        }
        state.textModel = models[0] ?? null
        state.toolCallModel = models.find((m) => m.capabilities.tool_call) ?? null
        state.reasoningModel = models.find((m) => m.capabilities.reasoning) ?? null
        state.attachmentModel = models.find((m) => m.capabilities.attachment) ?? null

        return {
          detail:
            `${models.length} model(s): text=${state.textModel?.id ?? "none"}, `
            + `tool_call=${state.toolCallModel?.id ?? "none"}, `
            + `reasoning=${state.reasoningModel?.id ?? "none"}, `
            + `attachment=${state.attachmentModel?.id ?? "none"}`,
          data: {
            count: models.length,
            selected: {
              textModelId: state.textModel?.id ?? null,
              toolCallModelId: state.toolCallModel?.id ?? null,
              reasoningModelId: state.reasoningModel?.id ?? null,
              attachmentModelId: state.attachmentModel?.id ?? null,
            },
            models: models.map((m) => ({
              id: m.id,
              name: m.modelName,
              providerKey: m.providerKey,
              protocol: m.protocol,
              capabilities: m.capabilities,
            })),
          },
        }
      })
    }

    // 4. text chat
    if (!state.http || state.projectId === null || !state.textModel) {
      skipCase(
        "text_chat",
        !state.http
          ? "skipped because login failed"
          : state.projectId === null
            ? "skipped because no project_id"
            : "no text model in catalog",
      )
    } else {
      const activeProjectId = state.projectId
      const activeModel = state.textModel
      const chatClient = new ChatClient({ modelId: activeModel.id }, state.http)
      await runCase("text_chat", async (signal) => {
        const result = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            input: [{ type: "message", role: "user", content: "Xin chào, trả lời 1 câu" }],
          },
          signal,
        )
        const text = extractAssistantText(result)
        if (result.finishReason !== "stop") {
          throw new Error(`Expected finishReason="stop", got ${String(result.finishReason)}`)
        }
        if (!result.streamFinished) {
          throw new Error("Stream did not emit stream.finished")
        }
        if (text.trim().length === 0) {
          throw new Error("Assistant response text was empty")
        }
        return {
          detail: `model=${activeModel.id} (${activeModel.modelName}), finish=stop, text="${truncateText(text, 80)}"`,
          data: {
            modelId: activeModel.id,
            modelName: activeModel.modelName,
            finishReason: result.finishReason,
            textLength: text.length,
            textPreview: truncateText(text, 200),
          },
        }
      })
    }

    // 5. tool loop
    if (!state.http || state.projectId === null || !state.toolCallModel) {
      skipCase(
        "tool_loop",
        !state.http
          ? "skipped because login failed"
          : state.projectId === null
            ? "skipped because no project_id"
            : "no model with tool_call capability in catalog",
      )
    } else {
      const activeProjectId = state.projectId
      const activeModel = state.toolCallModel
      const chatClient = new ChatClient({ modelId: activeModel.id }, state.http)
      await runCase("tool_loop", async (signal) => {
        const userMessage: ResponseInputItem = {
          type: "message",
          role: "user",
          content: "Ứng dụng Desktop đang chạy phiên bản nào?",
        }
        const instructions = "Hãy gọi tool get_app_version để lấy phiên bản ứng dụng Desktop trước khi trả lời."

        const first = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            instructions,
            input: [userMessage],
            tools: [GET_APP_VERSION_TOOL],
          },
          signal,
        )

        if (first.finishReason !== "tool_calls") {
          throw new Error(`Round 1 expected finishReason="tool_calls", got ${String(first.finishReason)}`)
        }
        const functionCalls = first.outputItems.filter(isFunctionCallItem)
        if (functionCalls.length === 0) {
          throw new Error("Round 1 returned finishReason=tool_calls without any function_call item")
        }

        const parsedCalls = functionCalls.map((call) => {
          let parsedArgs: unknown
          try {
            parsedArgs = JSON.parse(call.arguments)
          } catch (error) {
            throw new Error(
              `Round 1 function_call ${call.name} (${call.call_id}) had invalid JSON arguments: ${
                error instanceof Error ? error.message : String(error)
              }`,
            )
          }
          if (!isRecord(parsedArgs)) {
            throw new Error(`Round 1 function_call ${call.name} arguments did not parse to a JSON object`)
          }
          return {
            id: call.id,
            callId: call.call_id,
            name: call.name,
            arguments: parsedArgs,
          }
        })

        const hasExpectedTool = parsedCalls.some((call) => call.name === GET_APP_VERSION_TOOL.name)
        if (!hasExpectedTool) {
          throw new Error(
            `Round 1 expected tool "${GET_APP_VERSION_TOOL.name}", got ${parsedCalls.map((c) => c.name).join(", ")}`,
          )
        }

        const secondInput: ResponseInputItem[] = [
          userMessage,
          ...first.outputItems,
          ...functionCalls.map((call) => ({
            type: "function_call_output" as const,
            call_id: call.call_id,
            output: "2.4.1",
          })),
        ]

        const second = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            instructions,
            input: secondInput,
            tools: [GET_APP_VERSION_TOOL],
          },
          signal,
        )

        const finalText = extractAssistantText(second)
        if (second.finishReason !== "stop") {
          throw new Error(`Round 2 expected finishReason="stop", got ${String(second.finishReason)}`)
        }
        if (!second.streamFinished) {
          throw new Error("Round 2 stream did not emit stream.finished")
        }
        if (finalText.trim().length === 0) {
          throw new Error("Round 2 assistant response text was empty")
        }

        return {
          detail:
            `model=${activeModel.id} (${activeModel.modelName}), round1=tool_calls(${parsedCalls.length}), `
            + `round2=stop, text="${truncateText(finalText, 80)}"`,
          data: {
            modelId: activeModel.id,
            modelName: activeModel.modelName,
            firstFinishReason: first.finishReason,
            toolCalls: parsedCalls,
            replayedOutputItemTypes: first.outputItems.map((item) => item.type),
            secondFinishReason: second.finishReason,
            textLength: finalText.length,
            textPreview: truncateText(finalText, 200),
          },
        }
      })
    }

    // 6. reasoning model
    if (!state.http || state.projectId === null || !state.reasoningModel) {
      skipCase(
        "reasoning",
        !state.http
          ? "skipped because login failed"
          : state.projectId === null
            ? "skipped because no project_id"
            : "no model with reasoning capability in catalog",
      )
    } else {
      const activeProjectId = state.projectId
      const activeModel = state.reasoningModel
      const chatClient = new ChatClient({ modelId: activeModel.id, reasoningEffort: "medium" }, state.http)
      await runCase("reasoning", async (signal) => {
        const result = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            input: [{ type: "message", role: "user", content: "Tính 17 * 23 và trả lời ngắn gọn 1 câu." }],
          },
          signal,
        )
        if (result.finishReason !== "stop") {
          throw new Error(`Expected finishReason="stop", got ${String(result.finishReason)}`)
        }
        if (!result.streamFinished) {
          throw new Error("Stream did not emit stream.finished")
        }
        const reasoningItems = result.outputItems.filter((item) => item.type === "reasoning")
        const text = extractAssistantText(result)
        const reasoningDeltasArrived = result.reasoningDeltas.length > 0
        const reasoningItemsArrived = reasoningItems.length > 0

        return {
          detail:
            `model=${activeModel.id} (${activeModel.modelName}), effort=medium, finish=stop, `
            + `reasoningDeltas=${result.reasoningDeltas.length}, reasoningItems=${reasoningItems.length}`,
          data: {
            modelId: activeModel.id,
            modelName: activeModel.modelName,
            reasoningEffort: "medium",
            finishReason: result.finishReason,
            reasoningDeltasArrived,
            reasoningDeltaCount: result.reasoningDeltas.length,
            reasoningCharCount: result.reasoningText.length,
            reasoningItemsArrived,
            reasoningItemCount: reasoningItems.length,
            textLength: text.length,
            textPreview: truncateText(text, 200),
          },
        }
      })
    }

    // 7. image attachment
    if (!state.http || state.projectId === null || !state.attachmentModel) {
      skipCase(
        "image",
        !state.http
          ? "skipped because login failed"
          : state.projectId === null
            ? "skipped because no project_id"
            : "no model with attachment capability in catalog",
      )
    } else {
      const activeProjectId = state.projectId
      const activeModel = state.attachmentModel
      const chatClient = new ChatClient({ modelId: activeModel.id }, state.http)
      await runCase("image", async (signal) => {
        const result = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            input: [
              {
                type: "message",
                role: "user",
                content: [
                  { type: "input_text", text: "Mô tả ảnh này." },
                  { type: "input_image", image_url: ONE_PIXEL_PNG_DATA_URL },
                ],
              },
            ],
          },
          signal,
        )
        if (result.finishReason !== "stop") {
          throw new Error(`Expected finishReason="stop", got ${String(result.finishReason)}`)
        }
        if (!result.streamFinished) {
          throw new Error("Stream did not emit stream.finished")
        }
        const text = extractAssistantText(result)
        return {
          detail: `model=${activeModel.id} (${activeModel.modelName}), finish=stop, text="${truncateText(text, 80)}"`,
          data: {
            modelId: activeModel.id,
            modelName: activeModel.modelName,
            finishReason: result.finishReason,
            textLength: text.length,
            textPreview: truncateText(text, 200),
          },
        }
      })
    }

    // 8. system role in input[] (verifies wire-adapter hoists it to instructions)
    if (!state.http || state.projectId === null || !state.textModel) {
      skipCase(
        "system_role",
        !state.http
          ? "skipped because login failed"
          : state.projectId === null
            ? "skipped because no project_id"
            : "no text model in catalog",
      )
    } else {
      const activeProjectId = state.projectId
      const activeModel = state.textModel
      const chatClient = new ChatClient({ modelId: activeModel.id }, state.http)
      await runCase("system_role", async (signal) => {
        const result = await collectChatStream(
          chatClient,
          {
            project_id: activeProjectId,
            input: [
              { type: "message", role: "system", content: "Trả lời ngắn gọn tối đa 1 câu bằng tiếng Việt." },
              { type: "message", role: "user", content: "Xin chào" },
            ],
          },
          signal,
        )
        const text = extractAssistantText(result)
        if (result.finishReason !== "stop") {
          throw new Error(`Expected finishReason="stop", got ${String(result.finishReason)}`)
        }
        if (!result.streamFinished) {
          throw new Error("Stream did not emit stream.finished")
        }
        if (text.trim().length === 0) {
          throw new Error("Assistant response text was empty")
        }
        return {
          detail: `model=${activeModel.id} (${activeModel.modelName}), finish=stop, text="${truncateText(text, 80)}"`,
          data: {
            modelId: activeModel.id,
            modelName: activeModel.modelName,
            finishReason: result.finishReason,
            textLength: text.length,
            textPreview: truncateText(text, 200),
          },
        }
      })
    }

    // 9a. negative raw fetch: extra "stream": true -> HTTP 400 code "1000"
    if (!state.accessToken || !state.backendOrigin || state.projectId === null || !state.textModel) {
      skipCase("negative_unknown_field", "skipped because prerequisites (login/project/model) are missing")
    } else {
      const origin = state.backendOrigin
      const token = state.accessToken
      const activeProjectId = state.projectId
      const activeModelId = state.textModel.id
      await runCase("negative_unknown_field", async (signal) => {
        const res = await sendRawChatRequest(
          origin,
          token,
          {
            project_id: activeProjectId,
            model_id: activeModelId,
            stream: true,
            input: [{ type: "message", role: "user", content: "Xin chào" }],
          },
          signal,
        )
        if (res.status !== 400 || res.code !== API_RESPONSE_CODES.REQUEST_VALIDATION_FAILED) {
          throw new Error(
            `Expected HTTP 400 code="1000", got status=${res.status} code=${String(res.code)} error=${res.formattedError ?? res.bodyPreview}`,
          )
        }
        return {
          detail: `status=${res.status}, code="${res.code}", error="${truncateText(res.formattedError ?? res.bodyPreview, 120)}"`,
          data: {
            status: res.status,
            code: res.code,
            error: res.error,
            formattedError: res.formattedError,
          },
        }
      })
    }

    // 9b. negative raw fetch: model_id: 0 -> HTTP 400 code "1002"
    if (!state.accessToken || !state.backendOrigin || state.projectId === null) {
      skipCase("negative_invalid_model_id", "skipped because prerequisites (login/project) are missing")
    } else {
      const origin = state.backendOrigin
      const token = state.accessToken
      const activeProjectId = state.projectId
      await runCase("negative_invalid_model_id", async (signal) => {
        const res = await sendRawChatRequest(
          origin,
          token,
          {
            project_id: activeProjectId,
            model_id: 0,
            input: [{ type: "message", role: "user", content: "Xin chào" }],
          },
          signal,
        )
        if (res.status !== 400 || res.code !== API_RESPONSE_CODES.INVALID_REQUEST) {
          throw new Error(
            `Expected HTTP 400 code="1002", got status=${res.status} code=${String(res.code)} error=${res.formattedError ?? res.bodyPreview}`,
          )
        }
        return {
          detail: `status=${res.status}, code="${res.code}", error="${truncateText(res.formattedError ?? res.bodyPreview, 120)}"`,
          data: {
            status: res.status,
            code: res.code,
            error: res.error,
            formattedError: res.formattedError,
          },
        }
      })
    }

    // 9c. negative raw fetch: unassigned project_id -> observe and record (do not assert)
    if (!state.accessToken || !state.backendOrigin || !state.textModel) {
      skipCase("negative_unassigned_project", "skipped because prerequisites (login/model) are missing")
    } else {
      const origin = state.backendOrigin
      const token = state.accessToken
      const activeModelId = state.textModel.id
      await runCase("negative_unassigned_project", async (signal) => {
        const res = await sendRawChatRequest(
          origin,
          token,
          {
            project_id: unassignedProjectId,
            model_id: activeModelId,
            input: [{ type: "message", role: "user", content: "Xin chào" }],
          },
          signal,
        )
        const outcome = res.responseFailedMessage
          ? `response.failed="${truncateText(res.responseFailedMessage, 120)}"`
          : res.finishReason
            ? `response.completed finish_reason="${res.finishReason}"`
            : res.code
              ? `code="${res.code}" error="${truncateText(res.formattedError ?? res.bodyPreview, 120)}"`
              : `body="${truncateText(res.bodyPreview, 120)}"`
        return {
          detail: `observed project_id=${unassignedProjectId} -> status=${res.status}, ${outcome}`,
          data: {
            projectId: unassignedProjectId,
            status: res.status,
            contentType: res.contentType,
            code: res.code,
            error: res.error,
            formattedError: res.formattedError,
            sseEvents: res.sseEvents,
            responseFailedMessage: res.responseFailedMessage,
            finishReason: res.finishReason,
            bodyPreview: res.bodyPreview,
          },
        }
      })
    }
  } finally {
    if (state.http) {
      await state.http.close().catch(() => {})
    }
    if (prevApiLog === undefined) delete process.env.ENABLE_API_LOG
    else process.env.ENABLE_API_LOG = prevApiLog
    if (prevIpcLog === undefined) delete process.env.ENABLE_IPC_LOG
    else process.env.ENABLE_IPC_LOG = prevIpcLog
  }

  const finishedAt = new Date().toISOString()
  const summary = {
    pass: cases.filter((c) => c.status === "PASS").length,
    fail: cases.filter((c) => c.status === "FAIL").length,
    skip: cases.filter((c) => c.status === "SKIP").length,
    total: cases.length,
  }

  const report = redactUnknown<ProbeReport>(
    {
      startedAt,
      finishedAt,
      backendHost: state.backendOrigin || options.backendHost,
      summary,
      cases,
    },
    secrets,
  )

  if (options.outputPath) {
    const resolvedPath = resolve(options.outputPath)
    mkdirSync(dirname(resolvedPath), { recursive: true })
    writeFileSync(resolvedPath, `${JSON.stringify(report, null, 2)}\n`, "utf8")
  }

  return report
}

async function main(): Promise<void> {
  const backendHost = process.env.BACKEND_HOST?.trim() || resolveBackendHostFromEnvFile()
  const username = process.env.SIT_USERNAME?.trim() ?? ""
  const password = process.env.SIT_PASSWORD ?? ""
  const outputPath = process.env.SIT_PROBE_OUTPUT?.trim() || DEFAULT_OUTPUT_PATH

  const report = await runChatContractProbe({
    backendHost,
    username,
    password,
    outputPath,
  })

  if (report.summary.fail > 0) {
    process.exit(1)
  }
}

if (import.meta.main) {
  main().catch((error) => {
    const secrets = process.env.SIT_PASSWORD ? [process.env.SIT_PASSWORD] : []
    console.error(`FAIL probe — ${formatError(error, secrets)}`)
    process.exit(1)
  })
}
