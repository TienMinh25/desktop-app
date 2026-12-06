import { expect, test } from "bun:test"
import { Headers, Response } from "undici"
import { ModelCatalogResponseSchema } from "../../../src/contracts/model-catalog"
import { fetchModelCatalog } from "../../../src/domain/model-catalog/model-catalog-client"
import { BackendHttpClient } from "../../../src/infrastructure/http/backend-http-client"

const tokenProvider = {
  async getAccessToken() { return "login-token" },
  async refreshAccessToken() { return "refreshed-token" },
  async expireSession() {},
}

function validCatalogPayload() {
  return {
    extra_root: true,
    data: {
      extra_data: "ignored",
      providers: [
        {
          id: 2,
          provider_key: "openai-main",
          protocol: "openai-compatible",
          base_url: "https://api.example.test/v1",
          is_enable: true,
          sort_order: 20,
          extra_provider: 1,
          models: [
            {
              id: 202,
              model_name: "gpt-5-mini",
              release_date: "2026-01-01",
              capabilities: { attachment: false, reasoning: true, temperature: true, tool_call: true, extra_cap: 1 },
              context_window: 128000,
              max_output: 16384,
              is_enable: true,
              sort_order: 2,
            },
            {
              id: 201,
              model_name: "gpt-5",
              capabilities: { attachment: true, reasoning: true, temperature: false, tool_call: true },
              context_window: 256000,
              max_output: 32768,
              is_enable: true,
              sort_order: 1,
            },
            {
              id: 203,
              model_name: "gpt-disabled",
              capabilities: { attachment: false, reasoning: false, temperature: true, tool_call: false },
              context_window: 32000,
              max_output: 4096,
              is_enable: false,
              sort_order: 0,
            },
          ],
        },
        {
          id: 3,
          provider_key: "disabled-provider",
          protocol: "anthropic",
          is_enable: false,
          sort_order: 1,
          models: [
            {
              id: 301,
              model_name: "claude-hidden",
              capabilities: { attachment: true, reasoning: true, temperature: true, tool_call: true },
              context_window: 200000,
              max_output: 8192,
              is_enable: true,
              sort_order: 1,
            },
          ],
        },
        {
          id: 1,
          provider_key: "anthropic-main",
          protocol: "anthropic",
          is_enable: true,
          sort_order: 10,
          models: [
            {
              id: 101,
              model_name: "claude-sonnet",
              capabilities: { attachment: true, reasoning: true, temperature: true, tool_call: true },
              context_window: 200000,
              max_output: 16384,
              is_enable: true,
              sort_order: 1,
              extra_model: "ok",
            },
          ],
        },
      ],
    },
    metadata: { code: "0000", request_id: "req-1" },
  }
}

function backend(body: unknown) {
  const seen: Array<{ url: string; authorization: string | null }> = []
  const http = new BackendHttpClient("https://company.test", tokenProvider, undefined, async (input, init) => {
    seen.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") })
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  })
  return { http, seen }
}

test("ModelCatalogResponseSchema accepts valid payloads with unknown fields and rejects malformed ones", () => {
  expect(ModelCatalogResponseSchema.safeParse(validCatalogPayload()).success).toBe(true)

  expect(ModelCatalogResponseSchema.safeParse({
    data: { providers: [] },
    metadata: { code: "9000" },
  }).success).toBe(false)

  expect(ModelCatalogResponseSchema.safeParse({
    data: {},
    metadata: { code: "0000" },
  }).success).toBe(false)

  expect(ModelCatalogResponseSchema.safeParse({
    data: {
      providers: [{
        id: 1,
        provider_key: "p",
        protocol: "anthropic",
        is_enable: true,
        sort_order: 1,
        models: [{
          id: 1,
          model_name: "",
          capabilities: { attachment: "yes", reasoning: true, temperature: true, tool_call: true },
          context_window: 1000,
          max_output: 100,
          is_enable: true,
          sort_order: 1,
        }],
      }],
    },
    metadata: { code: "0000" },
  }).success).toBe(false)
})

test("fetchModelCatalog flattens, filters disabled items, and sorts by provider then model sort_order", async () => {
  const { http, seen } = backend(validCatalogPayload())
  expect(await fetchModelCatalog(http)).toEqual([
    {
      id: 101, capabilities: { attachment: true, reasoning: true, temperature: true, tool_call: true },
      modelName: "claude-sonnet",
      providerKey: "anthropic-main",
      protocol: "anthropic",
      contextWindow: 200000,
      maxOutput: 16384,
    },
    {
      id: 201, capabilities: { attachment: true, reasoning: true, temperature: false, tool_call: true },
      modelName: "gpt-5",
      providerKey: "openai-main",
      protocol: "openai-compatible",
      contextWindow: 256000,
      maxOutput: 32768,
    },
    {
      id: 202, capabilities: { attachment: false, reasoning: true, temperature: true, tool_call: true, extra_cap: 1 },
      modelName: "gpt-5-mini",
      providerKey: "openai-main",
      protocol: "openai-compatible",
      contextWindow: 128000,
      maxOutput: 16384,
    },
  ])
  expect(seen).toEqual([
    { url: "https://company.test/api/v2/model-catalog", authorization: "Bearer login-token" },
  ])
}, 30_000)

test("fetchModelCatalog rejects a malformed response", async () => {
  const { http } = backend({ data: { providers: "bad" }, metadata: { code: "0000" } })
  await expect(fetchModelCatalog(http)).rejects.toThrow("Backend returned no valid model catalog")
})
