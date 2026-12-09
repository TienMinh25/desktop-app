import { beforeAll, expect, it, spyOn } from "bun:test"
import { Headers, Response } from "undici"
import type { Response as UndiciResponse } from "undici-types"
import type { BackendFetch } from "../../../src/infrastructure/http/backend-http-client"
import { BackendHttpClient } from "../../../src/infrastructure/http/backend-http-client"
import { ChatClient } from "../../../src/domain/chat/chat-client"
import type { ChatClientConfig, ChatStreamEvent, ResponseInputItem } from "../../../src/domain/chat/types"
import { logger } from "../../../src/infrastructure/logging/logger"

const ONE_PIXEL_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAD0lEQVR4AQEEAPv/AP8AAAMBAQCNHeWCAAAAAElFTkSuQmCC"
const SAMPLE_PDF_DATA_URL = "data:application/pdf;base64,JVBERi0xLjQ="

// Verbatim SSE fixtures from .agents/tasks/chat-contract-v2/desktop-chat-api.md sections 3, 4, and 5.
const DOC_TEXT_ANSWER_SSE = [
  "event: response.created",
  'data: {"model":"gpt-4o","status":"in_progress"}',
  "",
  "event: response.output_item.added",
  'data: {"output_index":0,"item":{"type":"message","id":"msg_1"}}',
  "",
  "event: response.output_text.delta",
  'data: {"output_index":0,"item_id":"msg_1","content_index":0,"delta":"Xin"}',
  "",
  "event: response.output_text.delta",
  'data: {"output_index":0,"item_id":"msg_1","content_index":0,"delta":" chào!"}',
  "",
  "event: response.output_item.done",
  'data: {"output_index":0,"item_id":"msg_1"}',
  "",
  "event: response.completed",
  'data: {"status":"completed","finish_reason":"stop","usage":{"input_tokens":24,"output_tokens":8,"total_tokens":32,"input_tokens_details":{"cached_tokens":0}}}',
  "",
  "",
].join("\n")

const DOC_REASONING_SSE = [
  "event: response.output_item.added",
  'data: {"output_index":0,"item":{"type":"reasoning","id":"rs_1"}}',
  "",
  "event: response.reasoning_text.delta",
  'data: {"output_index":0,"item_id":"rs_1","content_index":0,"delta":"Đang phân tích yêu cầu."}',
  "",
  "event: response.reasoning_summary_text.delta",
  'data: {"output_index":0,"item_id":"rs_1","summary_index":0,"delta":"Đang tìm cách trả lời."}',
  "",
  "event: response.output_item.done",
  'data: {"output_index":0,"item":{"type":"reasoning","id":"rs_1","reasoning":{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque_example"}}}',
  "",
  "",
].join("\n")

const DOC_FUNCTION_CALL_SSE = [
  "event: response.created",
  'data: {"model":"gpt-4o","status":"in_progress"}',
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
].join("\n")

const DOC_RESPONSE_FAILED_SSE = [
  "event: response.failed",
  'data: {"status":"failed","error":{"message":"model does not support tool calls"}}',
  "",
  "",
].join("\n")

// Exact Go struct JSON field sets from backend pkg/models/v2/chat/request.go.
const GO_CHAT_REQUEST_KEYS = new Set([
  "project_id",
  "model_id",
  "input",
  "instructions",
  "max_output_tokens",
  "reasoning",
  "tools",
])
const GO_REASONING_CONFIG_KEYS = new Set(["effort"])
const GO_FUNCTION_TOOL_KEYS = new Set(["type", "name", "description", "parameters"])
const GO_INPUT_ITEM_KEYS = new Set([
  "type",
  "id",
  "role",
  "content",
  "call_id",
  "name",
  "arguments",
  "output",
  "reasoning",
])
const GO_CONTENT_PART_KEYS: Record<string, Set<string>> = {
  input_text: new Set(["type", "text"]),
  input_image: new Set(["type", "image_url"]),
  input_file: new Set(["type", "filename", "file_data"]),
}

function sseResponse(...events: string[]): UndiciResponse {
  return new Response(events.join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })
}

function createChatClient(
  fetchImpl: BackendFetch,
  config: ChatClientConfig = { modelId: 2 },
): ChatClient {
  const tokenProvider = {
    async getAccessToken() { return "test-token" },
    async refreshAccessToken() { return "refreshed-token" },
    async expireSession() {},
  }
  const backend = new BackendHttpClient("https://company.test", tokenProvider, undefined, fetchImpl)
  return new ChatClient(config, backend)
}

beforeAll(async () => {
  // Warm up BackendHttpClient's one-time Windows CA store load so the first test does not race the 5s default timeout.
  const warmup = createChatClient(async () => sseResponse(DOC_TEXT_ANSWER_SSE))
  await warmup.close()
}, 20_000)

async function collectEvents(stream: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

it("POSTs api/v2/chat/responses and assembles the doc section 3 text answer stream", async () => {
  let requestUrl = ""
  let sentBody: Record<string, unknown> | undefined
  const captured = {
    authorization: null as string | null,
    accept: null as string | null,
    contentType: null as string | null,
  }

  const client = createChatClient(async (input, init) => {
    requestUrl = String(input)
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    const headers = new Headers(init?.headers)
    captured.authorization = headers.get("authorization")
    captured.accept = headers.get("accept")
    captured.contentType = headers.get("content-type")
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  }, { modelId: 2 })

  try {
    const events = await collectEvents(
      client.stream({
        project_id: 7,
        model: "legacy-model-ignored",
        input: [{ role: "user", content: "Xin chào" }],
      }),
    )

    expect(requestUrl).toBe("https://company.test/api/v2/chat/responses")
    expect(captured.authorization).toBe("Bearer test-token")
    expect(captured.accept).toBe("text/event-stream")
    expect(captured.contentType).toBe("application/json")
    expect(sentBody).toEqual({
      project_id: 7,
      model_id: 2,
      input: [{ type: "message", role: "user", content: "Xin chào" }],
    })
    expect(sentBody).not.toHaveProperty("model")
    expect(sentBody).not.toHaveProperty("stream")
    expect(sentBody).not.toHaveProperty("provider")

    expect(events).toEqual([
      { type: "response.output_text.delta", delta: "Xin" },
      { type: "response.output_text.delta", delta: " chào!" },
      {
        type: "response.completed",
        output: [{ type: "message", id: "msg_1", role: "assistant", content: "Xin chào!" }],
        finish_reason: "stop",
      },
    ])
  } finally {
    await client.close()
  }
})

it("streams reasoning deltas and preserves the done reasoning item verbatim for replay", async () => {
  const sentBodies: Array<Record<string, unknown>> = []
  let callCount = 0
  const client = createChatClient(async (_input, init) => {
    callCount += 1
    sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    if (callCount === 1) {
      return sseResponse(
        DOC_REASONING_SSE,
        'event: response.completed\ndata: {"status":"completed","finish_reason":"stop"}\n\n',
      )
    }
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  }, { modelId: 2, reasoningEffort: "high" })

  try {
    const events = await collectEvents(
      client.stream({
        project_id: 7,
        input: [{ type: "message", role: "user", content: "Giải thích" }],
      }),
    )

    const expectedReasoningItem = {
      type: "reasoning",
      id: "rs_1",
      reasoning: {
        type: "reasoning",
        id: "rs_1",
        summary: [],
        encrypted_content: "opaque_example",
      },
    }

    expect(events).toEqual([
      { type: "response.reasoning_text.delta", delta: "Đang phân tích yêu cầu." },
      { type: "response.reasoning_summary_text.delta", delta: "Đang tìm cách trả lời." },
      {
        type: "response.completed",
        output: [expectedReasoningItem],
        finish_reason: "stop",
      },
    ])

    // Replay the verbatim reasoning item in a follow-up request.
    await collectEvents(
      client.stream({
        project_id: 7,
        input: [
          { type: "message", role: "user", content: "Giải thích" },
          { ...expectedReasoningItem, extra_local_field: "must-be-dropped" },
        ],
      }),
    )

    expect(sentBodies[0]).toMatchObject({ reasoning: { effort: "high" } })
    expect(sentBodies[1]?.input).toEqual([
      { type: "message", role: "user", content: "Giải thích" },
      expectedReasoningItem,
    ])
  } finally {
    await client.close()
  }
})

it("assembles the doc section 4 function call fixture with finish_reason tool_calls", async () => {
  const client = createChatClient(async () => sseResponse(DOC_FUNCTION_CALL_SSE), { modelId: 2 })
  try {
    const events = await collectEvents(
      client.stream({
        project_id: 7,
        input: [{ type: "message", role: "user", content: "Ứng dụng Desktop đang chạy phiên bản nào?" }],
      }),
    )

    expect(events).toEqual([
      {
        type: "response.completed",
        output: [
          {
            type: "function_call",
            id: "fc_1",
            call_id: "call_1",
            name: "get_app_version",
            arguments: '{"scope":"desktop"}',
          },
        ],
        finish_reason: "tool_calls",
      },
    ])
  } finally {
    await client.close()
  }
})

it("throws Error(error.message) on the doc section 5 response.failed event at stream start", async () => {
  const client = createChatClient(async () => sseResponse(DOC_RESPONSE_FAILED_SSE), { modelId: 2 })
  try {
    await expect(
      collectEvents(
        client.stream({
          project_id: 7,
          input: [{ type: "message", role: "user", content: "hi" }],
        }),
      ),
    ).rejects.toThrow(/^model does not support tool calls$/)
  } finally {
    await client.close()
  }
})

it("adapts legacy harness requests to exact Go ChatRequest wire schema with zero unknown keys", async () => {
  let sentBody: Record<string, unknown> | undefined
  const client = createChatClient(async (_input, init) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  }, { modelId: 9, reasoningEffort: "medium" })

  const legacyInput: ResponseInputItem[] = [
    { type: "message", role: "system", content: "First system rule." },
    { type: "message", role: "system", content: [{ type: "input_text", text: "Second system rule." }] },
    {
      role: "user",
      content: [
        { type: "input_text", text: "Check these files" },
        { type: "input_image", image_url: ONE_PIXEL_PNG_DATA_URL, detail: "high" },
        { type: "input_file", filename: "guide.pdf", file_data: SAMPLE_PDF_DATA_URL, detail: "low" },
      ],
    },
    {
      type: "reasoning",
      id: "rs_1",
      reasoning: { type: "thinking", thinking: "step", signature: "sig" },
      extra_field: "drop-me",
    },
    {
      type: "function_call",
      id: "fc_1",
      call_id: "call_1",
      name: "read",
      arguments: '{"path":"a.ts"}',
      status: "completed",
    },
    {
      type: "function_call_output",
      call_id: "call_1",
      output: [
        { type: "input_text", text: "line 1" },
        { type: "input_text", text: "line 2" },
      ],
    },
    {
      type: "message",
      id: "msg_old",
      role: "assistant",
      status: "completed",
      content: [
        { type: "output_text", text: "Checked a.ts. " },
        { type: "output_text", text: "All good." },
      ],
    },
  ]

  try {
    await collectEvents(
      client.stream({
        project_id: 7,
        model: "gpt-4o",
        max_output_tokens: 512,
        input: legacyInput,
        tools: [
          {
            type: "function",
            name: "read",
            description: "Read a file",
            parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
            strict: true,
          },
        ],
      }),
    )

    expect(sentBody).toBeDefined()
    const body = sentBody!

    // Compare every key at every depth against Go struct tags in pkg/models/v2/chat/request.go.
    for (const key of Object.keys(body)) {
      expect(GO_CHAT_REQUEST_KEYS.has(key)).toBe(true)
    }
    expect(body).not.toHaveProperty("model")
    expect(body).not.toHaveProperty("stream")
    expect(body).not.toHaveProperty("provider")

    expect(body.project_id).toBe(7)
    expect(body.model_id).toBe(9)
    expect(body.instructions).toBe("First system rule.\n\nSecond system rule.")
    expect(body.max_output_tokens).toBe(512)

    const reasoning = body.reasoning as Record<string, unknown>
    expect(Object.keys(reasoning).every((key) => GO_REASONING_CONFIG_KEYS.has(key))).toBe(true)
    expect(reasoning).toEqual({ effort: "medium" })

    const tools = body.tools as Array<Record<string, unknown>>
    expect(tools).toHaveLength(1)
    for (const tool of tools) {
      for (const key of Object.keys(tool)) {
        expect(GO_FUNCTION_TOOL_KEYS.has(key)).toBe(true)
      }
      expect(tool).not.toHaveProperty("strict")
    }

    const input = body.input as Array<Record<string, unknown>>
    expect(input.some((item) => item.role === "system")).toBe(false)
    for (const item of input) {
      for (const key of Object.keys(item)) {
        expect(GO_INPUT_ITEM_KEYS.has(key)).toBe(true)
      }
      if (item.type === "message" && Array.isArray(item.content)) {
        for (const part of item.content as Array<Record<string, unknown>>) {
          const allowed = GO_CONTENT_PART_KEYS[String(part.type)]
          expect(allowed).toBeDefined()
          for (const key of Object.keys(part)) {
            expect(allowed!.has(key)).toBe(true)
          }
          expect(part).not.toHaveProperty("detail")
        }
      }
    }

    expect(input).toEqual([
      {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "Check these files" },
          { type: "input_image", image_url: ONE_PIXEL_PNG_DATA_URL },
          { type: "input_file", filename: "guide.pdf", file_data: SAMPLE_PDF_DATA_URL },
        ],
      },
      {
        type: "reasoning",
        id: "rs_1",
        reasoning: { type: "thinking", thinking: "step", signature: "sig" },
      },
      {
        type: "function_call",
        id: "fc_1",
        call_id: "call_1",
        name: "read",
        arguments: '{"path":"a.ts"}',
      },
      {
        type: "function_call_output",
        call_id: "call_1",
        output: "line 1\nline 2",
      },
      {
        type: "message",
        role: "assistant",
        content: "Checked a.ts. All good.",
      },
    ])
  } finally {
    await client.close()
  }
})

it("sends tool media in one user message after the run of function_call_output items", async () => {
  let sentBody: Record<string, unknown> | undefined
  const client = createChatClient(async (_input, init) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  })
  const call = (id: string) => ({ type: "function_call", id: `fc_${id}`, call_id: id, name: "read_file", arguments: "{}" })

  try {
    await collectEvents(client.stream({
      project_id: 7,
      model: "gpt-4o",
      input: [
        { role: "user", content: "look" },
        call("c1"),
        call("c2"),
        { type: "function_call_output", call_id: "c1", output: [{ type: "input_text", text: "a.png" }, { type: "input_image", image_url: ONE_PIXEL_PNG_DATA_URL, detail: "auto" }] },
        { role: "system", content: "a reminder between tool outputs" },
        { type: "function_call_output", call_id: "c2", output: [{ type: "input_file", filename: "guide.pdf", file_data: SAMPLE_PDF_DATA_URL }] },
        { role: "user", content: "next" },
      ],
    }))

    expect((sentBody!.input as unknown[]).slice(3)).toEqual([
      { type: "function_call_output", call_id: "c1", output: "a.png\n[image attached in the next user message]" },
      { type: "function_call_output", call_id: "c2", output: "[file guide.pdf attached in the next user message]" },
      {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "Attachments from tool call c1:" },
          { type: "input_image", image_url: ONE_PIXEL_PNG_DATA_URL },
          { type: "input_text", text: "Attachments from tool call c2:" },
          { type: "input_file", filename: "guide.pdf", file_data: SAMPLE_PDF_DATA_URL },
        ],
      },
      { type: "message", role: "user", content: "next" },
    ])
  } finally {
    await client.close()
  }
})

it("rejects a delta whose item_id was never added instead of guessing by output_index", async () => {
  const client = createChatClient(async () => sseResponse([
    "event: response.output_item.added",
    'data: {"output_index":0,"item":{"type":"message","id":"msg_1"}}',
    "",
    "event: response.output_text.delta",
    'data: {"output_index":0,"item_id":"msg_other","content_index":0,"delta":"x"}',
    "",
    "",
  ].join("\n")))
  try {
    await expect(collectEvents(client.stream({ project_id: 7, model: "gpt-4o", input: [{ role: "user", content: "hi" }] })))
      .rejects.toThrow("response.output_text.delta refers to an unknown item_id")
  } finally {
    await client.close()
  }
})

it("assembles items in output_index order, handles omitted deltas, accepts >1MB frames, and stops at response.completed", async () => {
  const largeArgument = "x".repeat(1_100_000)
  const serializedArgs = JSON.stringify({ path: "large.txt", content: largeArgument })
  const stream = [
    "event: response.created",
    'data: {"model":"gpt-4o","status":"in_progress"}',
    "",
    "event: response.output_item.added",
    'data: {"output_index":1,"item":{"type":"function_call","id":"fc_large","call_id":"call_large","name":"write"}}',
    "",
    "event: response.output_item.added",
    'data: {"output_index":0,"item":{"type":"message","id":"msg_0"}}',
    "",
    "event: response.output_text.delta",
    'data: {"output_index":0,"item_id":"msg_0","content_index":0}',
    "",
    "event: response.output_text.delta",
    'data: {"output_index":0,"item_id":"msg_0","content_index":0,"delta":"Writing file."}',
    "",
    "event: response.function_call_arguments.delta",
    `data: ${JSON.stringify({ output_index: 1, item_id: "fc_large", delta: serializedArgs })}`,
    "",
    "event: response.output_item.done",
    'data: {"output_index":0,"item_id":"msg_0"}',
    "",
    "event: response.output_item.done",
    'data: {"output_index":1,"item_id":"fc_large"}',
    "",
    "event: response.completed",
    'data: {"status":"completed","finish_reason":"tool_calls"}',
    "",
    "event: response.failed",
    'data: {trailing garbage that must never be parsed}',
    "",
    "",
  ].join("\n")

  const client = createChatClient(async () => sseResponse(stream), { modelId: 2 })
  try {
    const events = await collectEvents(
      client.stream({ project_id: 1, input: [{ type: "message", role: "user", content: "write" }] }),
    )
    expect(events).toEqual([
      { type: "response.output_text.delta", delta: "Writing file." },
      {
        type: "response.completed",
        output: [
          { type: "message", id: "msg_0", role: "assistant", content: "Writing file." },
          { type: "function_call", id: "fc_large", call_id: "call_large", name: "write", arguments: serializedArgs },
        ],
        finish_reason: "tool_calls",
      },
    ])
  } finally {
    await client.close()
  }
})

it("surfaces HTTP status, metadata.code, and error text for API v2 non-2xx responses", async () => {
  const badField = createChatClient(
    async () =>
      new Response(
        JSON.stringify({
          metadata: { code: "1000" },
          error: [{ message: 'json: unknown field "stream"' }],
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    { modelId: 2 },
  )
  try {
    await expect(
      collectEvents(badField.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow('Responses endpoint returned 400 (code 1000): json: unknown field "stream"')
  } finally {
    await badField.close()
  }

  const invalidRequest = createChatClient(
    async () =>
      new Response(
        JSON.stringify({
          metadata: { code: "1002" },
          error: "model_id must be greater than zero",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    { modelId: 0 },
  )
  try {
    await expect(
      collectEvents(invalidRequest.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow("Responses endpoint returned 400 (code 1002): model_id must be greater than zero")
  } finally {
    await invalidRequest.close()
  }

  const forbidden = createChatClient(
    async () =>
      new Response(
        JSON.stringify({
          metadata: { code: "1003" },
          error: "missing permission chat.execute",
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      ),
    { modelId: 2 },
  )
  try {
    await expect(
      collectEvents(forbidden.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow("Responses endpoint returned 403 (code 1003): missing permission chat.execute")
  } finally {
    await forbidden.close()
  }

  const logError = spyOn(logger, "apiError")
  const plain503 = createChatClient(async () => new Response("backend unavailable", { status: 503 }), { modelId: 2 })
  try {
    await expect(
      collectEvents(plain503.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow(/^Responses endpoint returned 503$/)
    expect(logError).toHaveBeenCalledWith(
      "POST",
      "api/v2/chat/responses",
      expect.stringContaining("backend unavailable"),
      expect.any(Number),
    )
  } finally {
    logError.mockRestore()
    await plain503.close()
  }

  async function* brokenBody() {
    yield Buffer.from("private detail")
    throw new Error("connection interrupted")
  }
  const unreadable502 = createChatClient(async () => new Response(brokenBody(), { status: 502 }), { modelId: 2 })
  try {
    await expect(
      collectEvents(unreadable502.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow(/^Responses endpoint returned 502$/)
  } finally {
    await unreadable502.close()
  }
})

it.each([
  ["EOF after text delta", 'event: response.output_item.added\ndata: {"output_index":0,"item":{"type":"message","id":"msg_1"}}\n\nevent: response.output_text.delta\ndata: {"output_index":0,"item_id":"msg_1","content_index":0,"delta":"partial"}\n\n', "Responses stream ended before response.completed"],
  ["EOF after response.created", 'event: response.created\ndata: {"model":"gpt-4o","status":"in_progress"}\n\n', "Responses stream ended before response.completed"],
  ["[DONE] marker", "data: [DONE]\n\n", "Responses stream ended before response.completed"],
  ["malformed JSON", "event: response.created\ndata: {bad json}\n\n", "Invalid Responses stream event"],
  ["missing event name", 'data: {"status":"completed","finish_reason":"stop"}\n\n', "missing event name"],
  ["invalid finish_reason", 'event: response.completed\ndata: {"status":"completed","finish_reason":"length"}\n\n', "invalid finish_reason"],
])("rejects %s", async (_name, frames, expectedMessage) => {
  const client = createChatClient(async () => sseResponse(frames), { modelId: 2 })
  try {
    await expect(
      collectEvents(client.stream({ project_id: 7, input: [{ role: "user", content: "hi" }] })),
    ).rejects.toThrow(expectedMessage)
  } finally {
    await client.close()
  }
})

it("enforces gateway-independent media rules before sending", async () => {
  let called = false
  const client = createChatClient(async () => {
    called = true
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  }, { modelId: 2 })

  try {
    await expect(
      collectEvents(
        client.stream({
          project_id: 7,
          input: [{ role: "user", content: [{ type: "input_image", image_url: "https://example.com/a.png" }] }],
        }),
      ),
    ).rejects.toThrow("Base64 data URL")

    await expect(
      collectEvents(
        client.stream({
          project_id: 7,
          input: [{ role: "user", content: [{ type: "input_image", image_url: "data:image/svg+xml;base64,PHN2Zz4=" }] }],
        }),
      ),
    ).rejects.toThrow("Unsupported image MIME type")

    await expect(
      collectEvents(
        client.stream({
          project_id: 7,
          input: [
            {
              role: "user",
              content: [{ type: "input_file", filename: "../secret.pdf", file_data: SAMPLE_PDF_DATA_URL }],
            },
          ],
        }),
      ),
    ).rejects.toThrow("filename must not contain a path")

    expect(called).toBe(false)
  } finally {
    await client.close()
  }
})

it("cancels both pre-aborted and mid-stream requests via AbortSignal", async () => {
  let fetchCalled = false
  const preAbortedClient = createChatClient(async () => {
    fetchCalled = true
    return sseResponse(DOC_TEXT_ANSWER_SSE)
  }, { modelId: 2 })

  try {
    const preController = new AbortController()
    preController.abort(new Error("user stopped early"))
    await expect(
      collectEvents(
        preAbortedClient.stream(
          { project_id: 7, input: [{ role: "user", content: "hi" }] },
          preController.signal,
        ),
      ),
    ).rejects.toThrow("user stopped early")
    expect(fetchCalled).toBe(false)
  } finally {
    await preAbortedClient.close()
  }

  let abortController!: AbortController
  const midStreamClient = createChatClient(async (_input, init) => {
    async function* slowSse() {
      yield Buffer.from(
        'event: response.output_item.added\ndata: {"output_index":0,"item":{"type":"message","id":"msg_1"}}\n\n'
          + 'event: response.output_text.delta\ndata: {"output_index":0,"item_id":"msg_1","content_index":0,"delta":"part"}\n\n',
      )
      await new Promise<never>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason ?? new Error("aborted"))
          return
        }
        init?.signal?.addEventListener(
          "abort",
          () => reject(init.signal?.reason ?? new Error("aborted")),
          { once: true },
        )
      })
    }
    return new Response(slowSse(), { status: 200, headers: { "content-type": "text/event-stream" } })
  }, { modelId: 2 })

  try {
    abortController = new AbortController()
    const received: ChatStreamEvent[] = []
    await expect(
      (async () => {
        for await (const event of midStreamClient.stream(
          { project_id: 7, input: [{ role: "user", content: "hi" }] },
          abortController.signal,
        )) {
          received.push(event)
          if (event.type === "response.output_text.delta") {
            abortController.abort(new Error("user clicked stop"))
          }
        }
      })(),
    ).rejects.toThrow("user clicked stop")
    expect(received).toEqual([{ type: "response.output_text.delta", delta: "part" }])
  } finally {
    await midStreamClient.close()
  }
})
