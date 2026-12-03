import type { ModelCatalogEntry } from "../../../../contracts/model-catalog"
import type { ApprovalMode } from "../../../../contracts/permissions"
import {
  DEFAULT_EFFORT,
  STORAGE_KEYS,
  WORKSPACE_CONFIG,
  type ReasoningEffort,
} from "../../constants"
import { formatGeneralErrorMessage } from "../../utils/error-message"
import { createPersistedAppStore } from "../create-store"

export const MODEL_CATALOG_ERROR_MESSAGE = "Could not load the model list"

const PROMPT_SETTINGS_ACTIONS = {
  SET_MODEL: "promptSettings/setModel",
  SET_EFFORT: "promptSettings/setEffort",
  SET_APPROVAL_MODE: "promptSettings/setApprovalMode",
  SET_SKIP_FULL_ACCESS_WARNING: "promptSettings/setSkipFullAccessWarning",
  SELECT_FOLDER: "promptSettings/selectFolder",
  CLEAR_FOLDER: "promptSettings/clearFolder",
  LOAD_CATALOG: "promptSettings/loadCatalog",
  LOAD_CATALOG_SUCCESS: "promptSettings/loadCatalogSuccess",
  LOAD_CATALOG_FAILED: "promptSettings/loadCatalogFailed",
} as const

export interface FolderItem {
  name: string
  path: string
}

export function getPromptSendBlockedReason(state: {
  catalogError: string | null
  isCatalogLoading: boolean
  models: readonly ModelCatalogEntry[]
  selectedModel: string
}): string | null {
  if (state.catalogError) return MODEL_CATALOG_ERROR_MESSAGE
  if (state.isCatalogLoading && state.models.length === 0) return "Loading the model list"
  if (state.models.length === 0 || !state.selectedModel) return "No model available"
  return null
}

interface PromptSettingsState {
  models: ModelCatalogEntry[]
  isCatalogLoading: boolean
  catalogError: string | null
  selectedModel: string
  selectedEffort: ReasoningEffort
  approvalMode: ApprovalMode
  skipFullAccessWarning: boolean
  selectedFolder: FolderItem | null
  recentFolders: FolderItem[]

  actions: {
    loadModelCatalog: () => Promise<void>
    setSelectedModel: (model: string) => void
    setSelectedEffort: (effort: ReasoningEffort) => void
    setApprovalMode: (mode: ApprovalMode) => void
    setSkipFullAccessWarning: (skip: boolean) => void
    selectFolder: (folder: FolderItem) => void
    clearSelectedFolder: () => void
  }
}

function loadLegacyRecentFolders(): FolderItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RECENT_FOLDERS)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is FolderItem =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as FolderItem).name === "string" &&
        typeof (item as FolderItem).path === "string" &&
        (item as FolderItem).path !== "Local",
    )
  } catch {
    return []
  }
}

type PersistedPromptSettings = Pick<
  PromptSettingsState,
  "selectedModel" | "selectedEffort" | "approvalMode" | "skipFullAccessWarning" | "selectedFolder" | "recentFolders"
>

export const usePromptSettingsStore = createPersistedAppStore<
  PromptSettingsState,
  PersistedPromptSettings
>(
  "PromptSettingsStore",
  (set) => {
    let catalogLoadInFlight: Promise<void> | null = null

    return {
      models: [],
      isCatalogLoading: false,
      catalogError: null,
      selectedModel: "",
      selectedEffort: DEFAULT_EFFORT,
      approvalMode: "manual",
      skipFullAccessWarning: false,
      selectedFolder: null,
      recentFolders: loadLegacyRecentFolders(),

      actions: {
        loadModelCatalog: () => {
          if (catalogLoadInFlight) return catalogLoadInFlight
          set({ isCatalogLoading: true, catalogError: null }, false, PROMPT_SETTINGS_ACTIONS.LOAD_CATALOG)
          const run = (async () => {
            try {
              const result = await window.desktop.listModelCatalog()
              if (result.error !== null) {
                set(
                  { models: [], isCatalogLoading: false, catalogError: result.error },
                  false,
                  PROMPT_SETTINGS_ACTIONS.LOAD_CATALOG_FAILED,
                )
                return
              }
              set(
                (state) => {
                  const hasSelected = result.models.some((model) => model.modelName === state.selectedModel)
                  return {
                    models: result.models,
                    selectedModel: hasSelected ? state.selectedModel : (result.models[0]?.modelName ?? ""),
                    isCatalogLoading: false,
                    catalogError: null,
                  }
                },
                false,
                PROMPT_SETTINGS_ACTIONS.LOAD_CATALOG_SUCCESS,
              )
            } catch (cause) {
              set(
                {
                  models: [],
                  isCatalogLoading: false,
                  catalogError: formatGeneralErrorMessage(cause, MODEL_CATALOG_ERROR_MESSAGE),
                },
                false,
                PROMPT_SETTINGS_ACTIONS.LOAD_CATALOG_FAILED,
              )
            }
          })().finally(() => { catalogLoadInFlight = null })
          catalogLoadInFlight = run
          return run
        },

        setSelectedModel: (selectedModel) =>
          set({ selectedModel }, false, PROMPT_SETTINGS_ACTIONS.SET_MODEL),
        setSelectedEffort: (selectedEffort) =>
          set({ selectedEffort }, false, PROMPT_SETTINGS_ACTIONS.SET_EFFORT),
        setApprovalMode: (approvalMode) =>
          set({ approvalMode }, false, PROMPT_SETTINGS_ACTIONS.SET_APPROVAL_MODE),
        setSkipFullAccessWarning: (skipFullAccessWarning) =>
          set({ skipFullAccessWarning }, false, PROMPT_SETTINGS_ACTIONS.SET_SKIP_FULL_ACCESS_WARNING),

        selectFolder: (folder) =>
          set(
            (state) => {
              const filtered = state.recentFolders.filter((item) => item.path !== folder.path)
              return {
                selectedFolder: folder,
                recentFolders: [folder, ...filtered].slice(0, WORKSPACE_CONFIG.MAX_RECENT_FOLDERS),
              }
            },
            false,
            PROMPT_SETTINGS_ACTIONS.SELECT_FOLDER,
          ),

        clearSelectedFolder: () =>
          set({ selectedFolder: null }, false, PROMPT_SETTINGS_ACTIONS.CLEAR_FOLDER),

      },
    }
  },
  {
    name: "ccodex-prompt-settings",
    partialize: (state) => ({
      selectedModel: state.selectedModel,
      selectedEffort: state.selectedEffort,
      approvalMode: state.approvalMode,
      skipFullAccessWarning: state.skipFullAccessWarning,
      selectedFolder: state.selectedFolder,
      recentFolders: state.recentFolders,
    }),
  },
)
