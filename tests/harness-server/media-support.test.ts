import { expect, test } from "bun:test"
import type { ModelCatalogEntry } from "../../src/contracts/model-catalog"
import { createSupportsMediaInput } from "../../src/harness-server/media-support"

const CLAUDE: ModelCatalogEntry = {
  modelName: "claude-sonnet",
  providerKey: "anthropic-main",
  protocol: "anthropic",
  contextWindow: 200000,
  maxOutput: 16384,
}

const GPT: ModelCatalogEntry = {
  modelName: "gpt-5",
  providerKey: "openai-main",
  protocol: "openai-compatible",
  contextWindow: 256000,
  maxOutput: 32768,
}

test("supportsMediaInput gates media strictly to anthropic protocol and caches results", async () => {
  let fetches = 0
  const supportsMediaInput = createSupportsMediaInput(async () => {
    fetches += 1
    return [CLAUDE, GPT]
  })

  expect(await supportsMediaInput("claude-sonnet")).toBe(true)
  expect(await supportsMediaInput("gpt-5")).toBe(false)
  expect(await supportsMediaInput("claude-sonnet")).toBe(true)
  expect(fetches).toBe(1)
})

test("supportsMediaInput refetches once when asked about an unknown model", async () => {
  let fetches = 0
  const addedModel: ModelCatalogEntry = {
    modelName: "claude-opus",
    providerKey: "anthropic-main",
    protocol: "anthropic",
    contextWindow: 200000,
    maxOutput: 16384,
  }
  const supportsMediaInput = createSupportsMediaInput(async () => {
    fetches += 1
    return fetches === 1 ? [GPT] : [GPT, addedModel]
  })

  expect(await supportsMediaInput("gpt-5")).toBe(false)
  expect(fetches).toBe(1)

  expect(await supportsMediaInput("claude-opus")).toBe(true)
  expect(fetches).toBe(2)

  expect(await supportsMediaInput("claude-opus")).toBe(true)
  expect(fetches).toBe(2)

  expect(await supportsMediaInput("nonexistent-model")).toBe(false)
  expect(fetches).toBe(3)
})

test("supportsMediaInput returns false on catalog fetch errors", async () => {
  const failing = createSupportsMediaInput(async () => {
    throw new Error("network down")
  })
  expect(await failing("claude-sonnet")).toBe(false)

  let fetches = 0
  const failsOnRefetch = createSupportsMediaInput(async () => {
    fetches += 1
    if (fetches === 1) return [CLAUDE]
    throw new Error("refetch failed")
  })
  expect(await failsOnRefetch("claude-sonnet")).toBe(true)
  expect(await failsOnRefetch("unknown-model")).toBe(false)
  expect(await failsOnRefetch("claude-sonnet")).toBe(true)
})

test("refetches when the first catalog does not contain the requested model", async () => {
  let fetches = 0
  const supportsMediaInput = createSupportsMediaInput(async () => {
    fetches += 1
    return fetches === 1 ? [GPT] : [GPT, CLAUDE]
  })

  expect(await supportsMediaInput("claude-sonnet")).toBe(true)
  expect(fetches).toBe(2)
})
