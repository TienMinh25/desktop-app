import { afterEach, beforeAll, expect, it } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  ONE_PIXEL_PNG_DATA_URL,
  redactSecrets,
  runChatContractProbe,
  type ProbeReport,
} from "../../scripts/sit/chat-contract-probe"
import { getSystemCaCertificates } from "../../src/infrastructure/http/system-ca"

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  "project_id",
  "model_id",
  "input",
  "instructions",
  "max_output_tokens",
  "reasoning",
  "tools",
])

const TEST_USERNAME = "sit.tester"
const TEST_PASSWORD = "super-secret-sit-password-98765"
const TEST_ACCESS_TOKEN = "eyJhbGciOiJub25lIn0.secret-access-token-payload.sig"
const TEST_REFRESH_TOKEN = "secret-refresh-token-payload-xyz"

const tempDirs: string[] = []
const runningServers: Array<ReturnType<typeof Bun.serve>> = []

function createTempOutputPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "ccodex-sit-probe-"))
  tempDirs.push(dir)
  return join(dir, "sit-probe-result.json")
}

function sseResponse(frames: string[]): Response {
  return new Response(frames.join("\n"), {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    },
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

interface MockServerOptions {
  capabilities?: {
    tool_call: boolean
    reasoning: boolean
    attachment: boolean
  }
  stallChat?: boolean
  failLoginWithEcho?: boolean
}

function startMockSitServer(options: MockServerOptions = {}) {
  const caps = options.capabilities ?? { tool_call: true, reasoning: true, attachment: true }
  const seenChatRequests: Array<Record<string, unknown>> = []

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)

      if (req.method === "POST" && url.pathname === "/api/v2/auth/login") {
        const body = (await req.json()) as Record<string, unknown>
        if (options.failLoginWithEcho) {
          return jsonResponse(
            {
              metadata: { code: "1001" },
              error: `Invalid login for password=${String(body.password)} Bearer ${TEST_ACCESS_TOKEN}`,
            },
            401,
          )
        }
        if (body.username !== TEST_USERNAME || body.password !== TEST_PASSWORD) {
          return jsonResponse({ metadata: { code: "1001" }, error: "authentication failed" }, 401)
        }
        return jsonResponse({
          data: {
            access_token: TEST_ACCESS_TOKEN,
            refresh_token: TEST_REFRESH_TOKEN,
          },
          metadata: { code: "0000" },
        })
      }

      const authHeader = req.headers.get("authorization")
      if (authHeader !== `Bearer ${TEST_ACCESS_TOKEN}`) {
        return jsonResponse({ metadata: { code: "1001" }, error: "authentication is required" }, 401)
      }

      if (req.method === "GET" && url.pathname === "/api/v2/projects") {
        if (url.searchParams.get("source") !== "desktop-app") {
          return jsonResponse({ metadata: { code: "1000" }, error: [{ message: "invalid source" }] }, 400)
        }
        return jsonResponse({
          data: [
            { id: 99, key: "OLD-99", name: "Inactive Project", department_id: 1, is_active: false },
            { id: 7, key: "PRJ-7", name: "Desktop SIT Project", department_id: 2, is_active: true },
          ],
          metadata: {
            code: "0000",
            pagination: {
              page: 1,
              limit: 50,
              total_items: 2,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            },
          },
        })
      }

      if (req.method === "GET" && url.pathname === "/api/v2/model-catalog") {
        const models = [
          {
            id: 10,
            model_name: "gpt-4o-text",
            capabilities: { attachment: false, reasoning: false, temperature: true, tool_call: false },
            context_window: 128_000,
            max_output: 8192,
            is_enable: true,
            sort_order: 1,
          },
        ]
        if (caps.tool_call) {
          models.push({
            id: 11,
            model_name: "gpt-4o-tools",
            capabilities: { attachment: false, reasoning: false, temperature: true, tool_call: true },
            context_window: 128_000,
            max_output: 8192,
            is_enable: true,
            sort_order: 2,
          })
        }
        if (caps.reasoning) {
          models.push({
            id: 12,
            model_name: "o3-mini-reasoning",
            capabilities: { attachment: false, reasoning: true, temperature: false, tool_call: true },
            context_window: 200_000,
            max_output: 16_384,
            is_enable: true,
            sort_order: 3,
          })
        }
        if (caps.attachment) {
          models.push({
            id: 13,
            model_name: "gpt-4o-vision",
            capabilities: { attachment: true, reasoning: false, temperature: true, tool_call: true },
            context_window: 128_000,
            max_output: 8192,
            is_enable: true,
            sort_order: 4,
          })
        }
        return jsonResponse({
          data: {
            providers: [
              {
                id: 1,
                provider_key: "openai-sit",
                protocol: "openai-responses",
                is_enable: true,
                sort_order: 1,
                models,
              },
            ],
          },
          metadata: { code: "0000" },
        })
      }

      if (req.method === "POST" && url.pathname === "/api/v2/chat/responses") {
        if (options.stallChat) {
          return new Response(
            new ReadableStream({
              start() {
                // Intentionally never enqueue or close so AbortController triggers timeout.
              },
            }),
            { status: 200, headers: { "content-type": "text/event-stream" } },
          )
        }

        const body = (await req.json()) as Record<string, unknown>
        seenChatRequests.push(body)

        for (const key of Object.keys(body)) {
          if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
            return jsonResponse(
              {
                metadata: { code: "1000" },
                error: [{ message: `json: unknown field "${key}"` }],
              },
              400,
            )
          }
        }

        if (typeof body.model_id !== "number" || body.model_id <= 0) {
          return jsonResponse(
            {
              metadata: { code: "1002" },
              error: "model_id must be greater than zero",
            },
            400,
          )
        }

        const input = Array.isArray(body.input) ? (body.input as Array<Record<string, unknown>>) : []
        if (input.some((item) => item.role === "system")) {
          return jsonResponse(
            {
              metadata: { code: "1002" },
              error: "input role system is not allowed; use top-level instructions",
            },
            400,
          )
        }

        if (body.project_id !== 7) {
          return sseResponse([
            "event: response.failed",
            'data: {"status":"failed","error":{"message":"project not found"}}',
            "",
            "",
          ])
        }

        // Case 5: tool loop (model_id 11)
        if (body.model_id === 11) {
          const hasToolOutput = input.some((item) => item.type === "function_call_output")
          if (!hasToolOutput) {
            return sseResponse([
              "event: response.created",
              'data: {"model":"gpt-4o-tools","status":"in_progress"}',
              "",
              "event: response.output_item.added",
              'data: {"output_index":0,"item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"get_app_version"}}',
              "",
              "event: response.function_call_arguments.delta",
              'data: {"output_index":0,"item_id":"fc_1","delta":"{\\"scope\\":"}',
              "",
              "event: response.function_call_arguments.delta",
              'data: {"output_index":0,"item_id":"fc_1","delta":"\\"desktop\\"}"}',
              "",
              "event: response.output_item.done",
              'data: {"output_index":0,"item_id":"fc_1"}',
              "",
              "event: response.completed",
              'data: {"status":"completed","finish_reason":"tool_calls"}',
              "",
              "",
            ])
          }

          const toolOutput = input.find((item) => item.type === "function_call_output")
          if (toolOutput?.call_id !== "call_1" || toolOutput?.output !== "2.4.1") {
            return sseResponse([
              "event: response.failed",
              'data: {"status":"failed","error":{"message":"unexpected function_call_output"}}',
              "",
              "",
            ])
          }

          return sseResponse([
            "event: response.created",
            'data: {"model":"gpt-4o-tools","status":"in_progress"}',
            "",
            "event: response.output_item.added",
            'data: {"output_index":0,"item":{"type":"message","id":"msg_tool_2"}}',
            "",
            "event: response.output_text.delta",
            'data: {"output_index":0,"item_id":"msg_tool_2","content_index":0,"delta":"Ứng dụng Desktop đang chạy phiên bản 2.4.1."}',
            "",
            "event: response.output_item.done",
            'data: {"output_index":0,"item_id":"msg_tool_2"}',
            "",
            "event: response.completed",
            'data: {"status":"completed","finish_reason":"stop"}',
            "",
            "",
          ])
        }

        // Case 6: reasoning (model_id 12)
        if (body.model_id === 12) {
          const reasoning = body.reasoning as Record<string, unknown> | undefined
          if (reasoning?.effort !== "medium") {
            return sseResponse([
              "event: response.failed",
              'data: {"status":"failed","error":{"message":"expected reasoning.effort=medium"}}',
              "",
              "",
            ])
          }
          return sseResponse([
            "event: response.created",
            'data: {"model":"o3-mini-reasoning","status":"in_progress"}',
            "",
            "event: response.output_item.added",
            'data: {"output_index":0,"item":{"type":"reasoning","id":"rs_1"}}',
            "",
            "event: response.reasoning_text.delta",
            'data: {"output_index":0,"item_id":"rs_1","content_index":0,"delta":"17 * 23 = 391."}',
            "",
            "event: response.reasoning_summary_text.delta",
            'data: {"output_index":0,"item_id":"rs_1","summary_index":0,"delta":"Tính phép nhân."}',
            "",
            "event: response.output_item.done",
            'data: {"output_index":0,"item":{"type":"reasoning","id":"rs_1","reasoning":{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque_mock"}}}',
            "",
            "event: response.output_item.added",
            'data: {"output_index":1,"item":{"type":"message","id":"msg_rs_1"}}',
            "",
            "event: response.output_text.delta",
            'data: {"output_index":1,"item_id":"msg_rs_1","content_index":0,"delta":"17 * 23 = 391."}',
            "",
            "event: response.output_item.done",
            'data: {"output_index":1,"item_id":"msg_rs_1"}',
            "",
            "event: response.completed",
            'data: {"status":"completed","finish_reason":"stop"}',
            "",
            "",
          ])
        }

        // Case 7: image attachment (model_id 13)
        if (body.model_id === 13) {
          const firstMsg = input[0]
          const parts = Array.isArray(firstMsg?.content) ? (firstMsg.content as Array<Record<string, unknown>>) : []
          const imagePart = parts.find((part) => part.type === "input_image")
          if (imagePart?.image_url !== ONE_PIXEL_PNG_DATA_URL) {
            return sseResponse([
              "event: response.failed",
              'data: {"status":"failed","error":{"message":"missing expected 1-pixel PNG"}}',
              "",
              "",
            ])
          }
          return sseResponse([
            "event: response.created",
            'data: {"model":"gpt-4o-vision","status":"in_progress"}',
            "",
            "event: response.output_item.added",
            'data: {"output_index":0,"item":{"type":"message","id":"msg_img_1"}}',
            "",
            "event: response.output_text.delta",
            'data: {"output_index":0,"item_id":"msg_img_1","content_index":0,"delta":"Đây là một ảnh PNG 1x1 pixel."}',
            "",
            "event: response.output_item.done",
            'data: {"output_index":0,"item_id":"msg_img_1"}',
            "",
            "event: response.completed",
            'data: {"status":"completed","finish_reason":"stop"}',
            "",
            "",
          ])
        }

        // Cases 4 & 8: text_chat and system_role (model_id 10)
        const replyText =
          typeof body.instructions === "string" && body.instructions.length > 0
            ? "Xin chào, tôi tuân theo chỉ dẫn hệ thống."
            : "Xin chào! Tôi có thể giúp gì cho bạn?"

        return sseResponse([
          "event: response.created",
          'data: {"model":"gpt-4o-text","status":"in_progress"}',
          "",
          "event: response.output_item.added",
          'data: {"output_index":0,"item":{"type":"message","id":"msg_text_1"}}',
          "",
          "event: response.output_text.delta",
          `data: ${JSON.stringify({ output_index: 0, item_id: "msg_text_1", content_index: 0, delta: replyText })}`,
          "",
          "event: response.output_item.done",
          'data: {"output_index":0,"item_id":"msg_text_1"}',
          "",
          "event: response.completed",
          'data: {"status":"completed","finish_reason":"stop","usage":{"input_tokens":18,"output_tokens":10,"total_tokens":28}}',
          "",
          "",
        ])
      }

      return jsonResponse({ metadata: { code: "9000" }, error: "not found" }, 404)
    },
  })

  runningServers.push(server)
  return {
    origin: `http://127.0.0.1:${server.port}`,
    seenChatRequests,
  }
}

beforeAll(() => {
  // Warm up one-time Windows CA load so tests do not race default timeouts.
  getSystemCaCertificates()
}, 20_000)

afterEach(() => {
  while (runningServers.length > 0) {
    runningServers.pop()?.stop(true)
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

it("passes all 9 probe groups against a local mock SSE server and never leaks secrets", async () => {
  const { origin, seenChatRequests } = startMockSitServer()
  const outputPath = createTempOutputPath()
  const lines: string[] = []

  const report = await runChatContractProbe({
    backendHost: origin,
    username: TEST_USERNAME,
    password: TEST_PASSWORD,
    outputPath,
    writeLine: (line) => lines.push(line),
  })

  expect(report.summary).toEqual({ pass: 11, fail: 0, skip: 0, total: 11 })
  expect(lines).toHaveLength(11)
  for (const line of lines) {
    expect(line).toMatch(/^PASS \S+ — .+$/)
  }

  // Verify system_role actually moved role:"system" out of input[] into instructions.
  const systemReq = seenChatRequests.find(
    (req) => req.model_id === 10 && typeof req.instructions === "string" && req.instructions.includes("tiếng Việt"),
  )
  expect(systemReq).toBeDefined()
  expect(Array.isArray(systemReq?.input)).toBe(true)
  expect((systemReq?.input as Array<Record<string, unknown>>).some((item) => item.role === "system")).toBe(false)

  // Verify reasoning case captured deltas & replay item.
  const reasoningCase = report.cases.find((c) => c.name === "reasoning")
  expect(reasoningCase?.data?.reasoningDeltasArrived).toBe(true)
  expect(reasoningCase?.data?.reasoningItemsArrived).toBe(true)

  // Verify negative cases recorded exact status/code/error and response.failed message.
  const unknownFieldCase = report.cases.find((c) => c.name === "negative_unknown_field")
  expect(unknownFieldCase?.data?.status).toBe(400)
  expect(unknownFieldCase?.data?.code).toBe("1000")

  const invalidModelCase = report.cases.find((c) => c.name === "negative_invalid_model_id")
  expect(invalidModelCase?.data?.status).toBe(400)
  expect(invalidModelCase?.data?.code).toBe("1002")

  const unassignedProjectCase = report.cases.find((c) => c.name === "negative_unassigned_project")
  expect(unassignedProjectCase?.status).toBe("PASS")
  expect(unassignedProjectCase?.data?.status).toBe(200)
  expect(unassignedProjectCase?.data?.responseFailedMessage).toBe("project not found")

  // Verify written JSON matches returned report and contains zero secrets.
  const rawJson = readFileSync(outputPath, "utf8")
  const parsedJson = JSON.parse(rawJson) as ProbeReport
  expect(parsedJson.summary).toEqual(report.summary)

  const combinedOutput = `${lines.join("\n")}\n${rawJson}`
  expect(combinedOutput).not.toContain(TEST_PASSWORD)
  expect(combinedOutput).not.toContain(TEST_ACCESS_TOKEN)
  expect(combinedOutput).not.toContain(TEST_REFRESH_TOKEN)
})

it("skips tool_loop, reasoning, and image when catalog has no matching capabilities", async () => {
  const { origin } = startMockSitServer({
    capabilities: { tool_call: false, reasoning: false, attachment: false },
  })
  const outputPath = createTempOutputPath()
  const lines: string[] = []

  const report = await runChatContractProbe({
    backendHost: origin,
    username: TEST_USERNAME,
    password: TEST_PASSWORD,
    outputPath,
    writeLine: (line) => lines.push(line),
  })

  expect(report.summary).toEqual({ pass: 8, fail: 0, skip: 3, total: 11 })
  expect(report.cases.find((c) => c.name === "tool_loop")?.status).toBe("SKIP")
  expect(report.cases.find((c) => c.name === "reasoning")?.status).toBe("SKIP")
  expect(report.cases.find((c) => c.name === "image")?.status).toBe("SKIP")
})

it("redacts echoed credentials on login failure and skips dependent cases", async () => {
  const { origin } = startMockSitServer({ failLoginWithEcho: true })
  const outputPath = createTempOutputPath()
  const lines: string[] = []

  const report = await runChatContractProbe({
    backendHost: origin,
    username: TEST_USERNAME,
    password: TEST_PASSWORD,
    outputPath,
    writeLine: (line) => lines.push(line),
  })

  expect(report.summary.fail).toBe(1)
  expect(report.summary.skip).toBe(10)
  expect(report.cases[0]?.name).toBe("login")
  expect(report.cases[0]?.status).toBe("FAIL")

  const rawJson = readFileSync(outputPath, "utf8")
  const combined = `${lines.join("\n")}\n${rawJson}`
  expect(combined).not.toContain(TEST_PASSWORD)
  expect(combined).not.toContain(TEST_ACCESS_TOKEN)
  expect(combined).toContain("***")
  expect(redactSecrets(`Bearer ${TEST_ACCESS_TOKEN}`, [])).toBe("Bearer ***")
})

it("aborts stalled chat cases when the per-case AbortController timeout fires", async () => {
  const { origin } = startMockSitServer({
    capabilities: { tool_call: false, reasoning: false, attachment: false },
    stallChat: true,
  })
  const outputPath = createTempOutputPath()

  const report = await runChatContractProbe({
    backendHost: origin,
    username: TEST_USERNAME,
    password: TEST_PASSWORD,
    outputPath,
    caseTimeoutMs: 150,
    writeLine: () => {},
  })

  const textChat = report.cases.find((c) => c.name === "text_chat")
  expect(textChat?.status).toBe("FAIL")
  expect(textChat?.detail).toContain("timed out")
  expect(report.summary.fail).toBeGreaterThan(0)
})

it("exits with code 1 via CLI when any case fails and writes the JSON report", async () => {
  const { origin } = startMockSitServer({ failLoginWithEcho: true })
  const outputPath = createTempOutputPath()

  const proc = Bun.spawn([process.execPath, "scripts/sit/chat-contract-probe.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      BACKEND_HOST: origin,
      SIT_USERNAME: TEST_USERNAME,
      SIT_PASSWORD: TEST_PASSWORD,
      SIT_PROBE_OUTPUT: outputPath,
    },
    stdout: "pipe",
    stderr: "pipe",
  })

  const exitCode = await proc.exited
  const stdout = await new Response(proc.stdout).text()
  const rawJson = readFileSync(outputPath, "utf8")

  expect(exitCode).toBe(1)
  expect(stdout).toContain("FAIL login —")
  expect(stdout).not.toContain(TEST_PASSWORD)
  expect(rawJson).not.toContain(TEST_PASSWORD)
}, 30_000)
