import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import type { ModelCatalogEntry, ModelCatalogResult } from "../../src/contracts/model-catalog"
import { ModelEffortSelector } from "../../src/desktop/renderer/pages/WorkspacePage/components/PromptBar/components/ModelEffortSelector"
import {
  getPromptSendBlockedReason,
  MODEL_CATALOG_ERROR_MESSAGE,
  usePromptSettingsStore,
} from "../../src/desktop/renderer/stores/workspace/prompt-settings.store"

const CLAUDE: ModelCatalogEntry = {
  id: 1,
  modelName: "claude-sonnet",
  providerKey: "anthropic-main",
  protocol: "anthropic",
  contextWindow: 200000,
  maxOutput: 16384,
}

const GPT: ModelCatalogEntry = {
  id: 1,
  modelName: "gpt-5",
  providerKey: "openai-main",
  protocol: "openai-compatible",
  contextWindow: 256000,
  maxOutput: 32768,
}

function withDesktopMock(
  listModelCatalog: () => Promise<ModelCatalogResult>,
  run: () => void | Promise<void>,
): Promise<void> {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { desktop: { listModelCatalog } },
  })
  return Promise.resolve()
    .then(run)
    .finally(() => {
      usePromptSettingsStore.setState({ models: [], isCatalogLoading: false, catalogError: null, selectedModel: "" })
      if (original) Object.defineProperty(globalThis, "window", original)
      else Reflect.deleteProperty(globalThis, "window")
    })
}

test("loadModelCatalog selects the first catalog model when the stored model is missing", async () => {
  await withDesktopMock(
    async () => ({ models: [CLAUDE, { ...GPT, modelName: "deepseek-flash" }], error: null }),
    async () => {
      usePromptSettingsStore.setState({ selectedModel: "legacy-missing-model" })
      await usePromptSettingsStore.getState().actions.loadModelCatalog()

      const state = usePromptSettingsStore.getState()
      expect(state.selectedModel).toBe("claude-sonnet")
      expect(state.models).toEqual([CLAUDE, { ...GPT, modelName: "deepseek-flash" }])
      expect(state.catalogError).toBeNull()
    },
  )
})

test("loadModelCatalog preserves the stored model when it exists in the catalog", async () => {
  await withDesktopMock(
    async () => ({ models: [CLAUDE, GPT], error: null }),
    async () => {
      usePromptSettingsStore.setState({ selectedModel: "gpt-5" })
      await usePromptSettingsStore.getState().actions.loadModelCatalog()

      expect(usePromptSettingsStore.getState().selectedModel).toBe("gpt-5")
    },
  )
})

test("catalog load failure blocks prompt sending and shows the error, a later load clears it", async () => {
  let attempt = 0
  await withDesktopMock(
    async () => {
      attempt += 1
      if (attempt === 1) return { models: [], error: "network down" }
      return { models: [CLAUDE], error: null }
    },
    async () => {
      await usePromptSettingsStore.getState().actions.loadModelCatalog()
      const failedState = usePromptSettingsStore.getState()
      expect(failedState.catalogError).toBe("network down")
      expect(getPromptSendBlockedReason(failedState)).toBe(MODEL_CATALOG_ERROR_MESSAGE)

      const html = renderToStaticMarkup(
        <ModelEffortSelector
          models={failedState.models}
          selectedModel={failedState.selectedModel}
          selectedEffort={failedState.selectedEffort}
          isCatalogLoading={failedState.isCatalogLoading}
          catalogError={failedState.catalogError}
          onSelectModel={() => {}}
          onSelectEffort={() => {}}
        />,
      )
      expect(html).toContain(MODEL_CATALOG_ERROR_MESSAGE)
      expect(html).not.toContain("Retry")

      await usePromptSettingsStore.getState().actions.loadModelCatalog()
      const recoveredState = usePromptSettingsStore.getState()
      expect(recoveredState.catalogError).toBeNull()
      expect(recoveredState.selectedModel).toBe("claude-sonnet")
      expect(getPromptSendBlockedReason(recoveredState)).toBeNull()
    },
  )
})

test("project drafts are keyed by the numeric project id", () => {
  const { actions } = usePromptSettingsStore.getState()
  actions.reset()
  actions.openProjectDraft(42)
  expect(usePromptSettingsStore.getState().drafts[42]).toBeDefined()
  actions.promoteDraftToSession(42, "sess-new")
  expect(usePromptSettingsStore.getState().drafts[42]).toBeUndefined()
  actions.openProjectDraft(7)
  actions.clearProjectDraft(7)
  expect(usePromptSettingsStore.getState().drafts[7]).toBeUndefined()
  actions.reset()
})

test("skipFullAccessWarningSessions is scoped per session and promotes from draft to new session", () => {
  const { actions } = usePromptSettingsStore.getState()
  actions.reset()

  actions.setSkipFullAccessWarning("sess-a", true)
  expect(usePromptSettingsStore.getState().skipFullAccessWarningSessions["sess-a"]).toBe(true)
  expect(usePromptSettingsStore.getState().skipFullAccessWarningSessions["sess-b"]).toBeUndefined()

  actions.setSkipFullAccessWarning("draft:1", true)
  actions.promoteDraftToSession(1, "sess-new")
  const afterPromote = usePromptSettingsStore.getState().skipFullAccessWarningSessions
  expect(afterPromote["sess-new"]).toBe(true)
  expect(afterPromote["draft:1"]).toBeUndefined()

  actions.setSkipFullAccessWarning("draft:2", true)
  actions.clearProjectDraft(2)
  expect(usePromptSettingsStore.getState().skipFullAccessWarningSessions["draft:2"]).toBeUndefined()

  actions.clearSessionSettings("sess-a")
  expect(usePromptSettingsStore.getState().skipFullAccessWarningSessions["sess-a"]).toBeUndefined()
  actions.reset()
})

test("sessionSettings preserves table segments and pastedTextChips across session switches", () => {
  const { actions } = usePromptSettingsStore.getState()
  actions.reset()

  const tableSeg = { type: "table" as const, markdown: "| A | B |\n| --- | --- |\n| 1 | 2 |" }
  const chip = { id: "chip-1", title: "Long text", content: "x".repeat(1500) }
  actions.updateSessionSettings("sess-a", {
    segments: [tableSeg],
    pastedTextChips: [chip],
  })
  actions.updateSessionSettings("sess-b", { promptText: "hello" })

  const state = usePromptSettingsStore.getState()
  expect(state.sessionSettings["sess-a"]?.segments).toEqual([tableSeg])
  expect(state.sessionSettings["sess-a"]?.pastedTextChips).toEqual([chip])
  expect(state.sessionSettings["sess-b"]?.segments).toEqual([])
  actions.reset()
})
