import { expect, test } from "bun:test"
import type { ModelCatalogEntry } from "../../src/contracts/model-catalog"
import { createModelCatalogLoader } from "../../src/desktop/main/model-catalog-loader"

const MODEL_A: ModelCatalogEntry = {
  id: 1, capabilities: { attachment: true, reasoning: true, temperature: true, tool_call: true },
  modelName: "claude-sonnet",
  providerKey: "anthropic-main",
  protocol: "anthropic",
  contextWindow: 200000,
  maxOutput: 16384,
}

const MODEL_B: ModelCatalogEntry = {
  id: 1, capabilities: { attachment: true, reasoning: true, temperature: true, tool_call: true },
  modelName: "gpt-5",
  providerKey: "openai-main",
  protocol: "openai-compatible",
  contextWindow: 256000,
  maxOutput: 32768,
}

test("createModelCatalogLoader falls back to the last successful catalog when a later fetch fails", async () => {
  const outcomes: Array<() => Promise<ModelCatalogEntry[]>> = [
    async () => [MODEL_A],
    async () => { throw new Error("network down") },
    async () => [MODEL_B],
    async () => { throw new Error("timeout") },
  ]
  let call = 0
  const load = createModelCatalogLoader(() => outcomes[call++]!())

  expect(await load()).toEqual({ models: [MODEL_A], error: null })
  expect(await load()).toEqual({ models: [MODEL_A], error: null })
  expect(await load()).toEqual({ models: [MODEL_B], error: null })
  expect(await load()).toEqual({ models: [MODEL_B], error: null })
})

test("createModelCatalogLoader returns an error when no fetch has ever succeeded", async () => {
  const load = createModelCatalogLoader(async () => {
    throw new Error("Backend unavailable")
  })
  expect(await load()).toEqual({ models: [], error: "Backend unavailable" })
})
