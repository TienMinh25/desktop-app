import type { ModelCatalogItem } from "../../../../contracts/model-catalog"
import type { ApprovalMode } from "../../../../contracts/permissions"
import {
  DEFAULT_EFFORT,
  STORAGE_KEYS,
  WORKSPACE_CONFIG,
  type ReasoningEffort,
} from "../../constants"
import { formatGeneralErrorMessage } from "../../utils/error-message"
import { createPersistedAppStore } from "../create-store"

const PROMPT_SETTINGS_ACTIONS = {
  SET_MODEL: "promptSettings/setModel",
  SET_EFFORT: "promptSettings/setEffort",
  SET_APPROVAL_MODE: "promptSettings/setApprovalMode",
  SET_SKIP_FULL_ACCESS_WARNING: "promptSettings/setSkipFullAccessWarning",
  SELECT_FOLDER: "promptSettings/selectFolder",
  CLEAR_FOLDER: "promptSettings/clearFolder",
  CATALOG_LOADING: "promptSettings/catalogLoading",
  CATALOG_LOADED: "promptSettings/catalogLoaded",
  CATALOG_FAILED: "promptSettings/catalogFailed",
} as const

export interface FolderItem {
  name: string
  path: string
}

interface PromptSettingsState {
  // Only models from the backend catalog, a name outside it is rejected by the chat API
  modelOptions: ModelCatalogItem[]
  isModelCatalogLoading: boolean
  modelCatalogError: string | null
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
  (set, get) => ({
    modelOptions: [],
    isModelCatalogLoading: false,
    modelCatalogError: null,
    // Empty until the catalog loads, sending is blocked meanwhile
    selectedModel: "",
    selectedEffort: DEFAULT_EFFORT,
    approvalMode: "manual",
    skipFullAccessWarning: false,
    selectedFolder: null,
    recentFolders: loadLegacyRecentFolders(),

    actions: {
      loadModelCatalog: async () => {
        if (get().isModelCatalogLoading) return
        set({ isModelCatalogLoading: true }, false, PROMPT_SETTINGS_ACTIONS.CATALOG_LOADING)
        try {
          const models = await window.desktop.listModelCatalog()
          if (models.length === 0) {
            // Keep the saved choice for when the admin enables models again
            set({ modelOptions: [], modelCatalogError: null, isModelCatalogLoading: false }, false, PROMPT_SETTINGS_ACTIONS.CATALOG_LOADED)
            return
          }
          const currentSelected = get().selectedModel
          const hasCurrent = models.some((m) => m.name === currentSelected)
          const defaultModel = models.find((m) => m.isDefault)?.name ?? models[0]!.name
          set(
            {
              modelOptions: models,
              modelCatalogError: null,
              selectedModel: hasCurrent ? currentSelected : defaultModel,
              isModelCatalogLoading: false,
            },
            false,
            PROMPT_SETTINGS_ACTIONS.CATALOG_LOADED,
          )
        } catch (error) {
          set(
            { modelCatalogError: formatGeneralErrorMessage(error), isModelCatalogLoading: false },
            false,
            PROMPT_SETTINGS_ACTIONS.CATALOG_FAILED,
          )
        }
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
  }),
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
