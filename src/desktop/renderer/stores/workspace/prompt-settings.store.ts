import type { PromptImageAttachment } from "../../../../contracts/commands"
import type { ModelCatalogEntry } from "../../../../contracts/model-catalog"
import type { ApprovalMode } from "../../../../contracts/permissions"
import {
  DEFAULT_EFFORT,
  DESKTOP_MESSAGES,
  WORKSPACE_CONFIG,
  type ReasoningEffort,
} from "../../constants"
import { formatGeneralErrorMessage } from "../../utils/error-message"
import { createPersistedAppStore } from "../create-store"

export const MODEL_CATALOG_ERROR_MESSAGE = DESKTOP_MESSAGES.MODELS.CATALOG_LOAD_FAILED

const PROMPT_SETTINGS_ACTIONS = {
  SET_MODEL: "promptSettings/setModel",
  SET_EFFORT: "promptSettings/setEffort",
  SET_APPROVAL_MODE: "promptSettings/setApprovalMode",
  SET_SKIP_FULL_ACCESS_WARNING: "promptSettings/setSkipFullAccessWarning",
  SELECT_FOLDER: "promptSettings/selectFolder",
  CLEAR_FOLDER: "promptSettings/clearFolder",
  OPEN_DRAFT: "promptSettings/openDraft",
  UPDATE_DRAFT: "promptSettings/updateDraft",
  CLEAR_DRAFT: "promptSettings/clearDraft",
  PROMOTE_DRAFT: "promptSettings/promoteDraft",
  LOAD_SESSION: "promptSettings/loadSession",
  UPDATE_SESSION: "promptSettings/updateSession",
  CLEAR_SESSION: "promptSettings/clearSession",
  CATALOG_LOADING: "promptSettings/catalogLoading",
  CATALOG_LOADED: "promptSettings/catalogLoaded",
  CATALOG_FAILED: "promptSettings/catalogFailed",
  RESET: "promptSettings/reset",
} as const

export interface FolderItem {
  name: string
  path: string
}

export interface PastedTextChip {
  id: string
  title: string
  content: string
}

export type PromptSegment =
  | { type: "text"; text: string }
  | { type: "file"; path: string; name: string }
  | { type: "table"; markdown: string }

export interface ProjectDraft {
  promptText: string
  images: PromptImageAttachment[]
  segments?: PromptSegment[]
  pastedTextChips?: PastedTextChip[]
  model: string
  effort: ReasoningEffort
  approvalMode: ApprovalMode
  folder: FolderItem | null
}

export interface SessionSettings {
  promptText: string
  images: PromptImageAttachment[]
  segments?: PromptSegment[]
  pastedTextChips?: PastedTextChip[]
  model: string
  effort: ReasoningEffort
  approvalMode: ApprovalMode
  folder: FolderItem | null
}

export function getDefaultModelName(models: readonly ModelCatalogEntry[]): string {
  return models[0]?.modelName ?? ""
}

function createDefaultDraft(models: readonly ModelCatalogEntry[]): ProjectDraft {
  return {
    promptText: "",
    images: [],
    segments: [],
    pastedTextChips: [],
    model: getDefaultModelName(models),
    effort: DEFAULT_EFFORT,
    approvalMode: "manual",
    folder: null,
  }
}

export function getPromptSendBlockedReason(state: {
  catalogError: string | null
  isCatalogLoading: boolean
  models: readonly ModelCatalogEntry[]
  selectedModel: string
}): string | null {
  if (state.catalogError) return MODEL_CATALOG_ERROR_MESSAGE
  if (state.isCatalogLoading && state.models.length === 0) return DESKTOP_MESSAGES.MODELS.CATALOG_LOADING
  if (state.models.length === 0 || !state.selectedModel) return DESKTOP_MESSAGES.MODELS.NO_MODEL_AVAILABLE
  return null
}

interface PromptSettingsState {
  models: ModelCatalogEntry[]
  isCatalogLoading: boolean
  catalogError: string | null
  selectedModel: string
  selectedEffort: ReasoningEffort
  approvalMode: ApprovalMode
  skipFullAccessWarningSessions: Record<string, boolean>
  selectedFolder: FolderItem | null
  recentFolders: FolderItem[]
  drafts: Record<number, ProjectDraft>
  sessionSettings: Record<string, SessionSettings>

  actions: {
    loadModelCatalog: () => Promise<void>
    setSelectedModel: (model: string) => void
    setSelectedEffort: (effort: ReasoningEffort) => void
    setApprovalMode: (mode: ApprovalMode) => void
    setSkipFullAccessWarning: (sessionKey: string, skip: boolean) => void
    selectFolder: (folder: FolderItem) => void
    clearSelectedFolder: () => void
    openProjectDraft: (projectId: number) => void
    updateProjectDraft: (projectId: number, patch: Partial<ProjectDraft>) => void
    clearProjectDraft: (projectId: number) => void
    promoteDraftToSession: (projectId: number, sessionId: string) => void
    loadSessionSettings: (sessionId: string) => void
    updateSessionSettings: (sessionId: string, patch: Partial<SessionSettings>) => void
    clearSessionSettings: (sessionId: string) => void
    reset: () => void
  }
}

type PersistedPromptSettings = Pick<
  PromptSettingsState,
  "selectedModel" | "selectedEffort" | "approvalMode" | "skipFullAccessWarningSessions" | "selectedFolder" | "recentFolders"
>

export const usePromptSettingsStore = createPersistedAppStore<
  PromptSettingsState,
  PersistedPromptSettings
>(
  "PromptSettingsStore",
  (set, get) => ({
    models: [],
    isCatalogLoading: false,
    catalogError: null,
    // Empty until the catalog loads, sending is blocked meanwhile
    selectedModel: "",
    selectedEffort: DEFAULT_EFFORT,
    approvalMode: "manual",
    skipFullAccessWarningSessions: {},
    selectedFolder: null,
    recentFolders: [],
    drafts: {},
    sessionSettings: {},

    actions: {
      loadModelCatalog: async () => {
        if (get().isCatalogLoading) return
        set({ isCatalogLoading: true, catalogError: null }, false, PROMPT_SETTINGS_ACTIONS.CATALOG_LOADING)
        try {
          const result = await window.desktop.listModelCatalog()
          if (result.error !== null) {
            set({ models: [], isCatalogLoading: false, catalogError: result.error }, false, PROMPT_SETTINGS_ACTIONS.CATALOG_FAILED)
            return
          }
          const hasSelected = result.models.some((model) => model.modelName === get().selectedModel)
          const defaultModel = getDefaultModelName(result.models)
          set(
            (state) => {
              const updatedDrafts: Record<number, ProjectDraft> = {}
              for (const [pid, draft] of Object.entries(state.drafts)) {
                const draftModelValid = result.models.some((m) => m.modelName === draft.model)
                updatedDrafts[Number(pid)] = draftModelValid ? draft : { ...draft, model: defaultModel }
              }
              return {
                models: result.models,
                selectedModel: hasSelected ? state.selectedModel : defaultModel,
                drafts: updatedDrafts,
                isCatalogLoading: false,
                catalogError: null,
              }
            },
            false,
            PROMPT_SETTINGS_ACTIONS.CATALOG_LOADED,
          )
        } catch (cause) {
          set(
            { models: [], isCatalogLoading: false, catalogError: formatGeneralErrorMessage(cause, MODEL_CATALOG_ERROR_MESSAGE) },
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
      setSkipFullAccessWarning: (sessionKey, skip) =>
        set(
          (state) => ({
            skipFullAccessWarningSessions: {
              ...state.skipFullAccessWarningSessions,
              [sessionKey]: skip,
            },
          }),
          false,
          PROMPT_SETTINGS_ACTIONS.SET_SKIP_FULL_ACCESS_WARNING,
        ),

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

      openProjectDraft: (projectId) =>
        set(
          (state) => {
            const existing = state.drafts[projectId]
            const draft = existing ?? createDefaultDraft(state.models)
            return {
              drafts: existing ? state.drafts : { ...state.drafts, [projectId]: draft },
              selectedModel: draft.model || getDefaultModelName(state.models),
              selectedEffort: draft.effort,
              approvalMode: draft.approvalMode,
              selectedFolder: draft.folder,
            }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.OPEN_DRAFT,
        ),

      updateProjectDraft: (projectId, patch) =>
        set(
          (state) => {
            const base = state.drafts[projectId] ?? createDefaultDraft(state.models)
            return {
              drafts: {
                ...state.drafts,
                [projectId]: { ...base, ...patch },
              },
            }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.UPDATE_DRAFT,
        ),

      clearProjectDraft: (projectId) =>
        set(
          (state) => {
            const draftWarnKey = `draft:${projectId}`
            const hasDraft = Boolean(state.drafts[projectId])
            const hasWarning = Boolean(state.skipFullAccessWarningSessions[draftWarnKey])
            if (!hasDraft && !hasWarning) return state
            const next = { ...state.drafts }
            delete next[projectId]
            const nextWarnings = { ...state.skipFullAccessWarningSessions }
            delete nextWarnings[draftWarnKey]
            return { drafts: next, skipFullAccessWarningSessions: nextWarnings }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.CLEAR_DRAFT,
        ),

      promoteDraftToSession: (projectId, sessionId) =>
        set(
          (state) => {
            const draft = state.drafts[projectId]
            const nextDrafts = { ...state.drafts }
            delete nextDrafts[projectId]
            const draftWarnKey = `draft:${projectId}`
            const nextWarnings = { ...state.skipFullAccessWarningSessions }
            if (nextWarnings[draftWarnKey]) {
              nextWarnings[sessionId] = true
              delete nextWarnings[draftWarnKey]
            }
            const saved: SessionSettings = {
              promptText: "",
              images: [],
              segments: [],
              pastedTextChips: [],
              model: draft?.model || state.selectedModel || getDefaultModelName(state.models),
              effort: draft?.effort ?? state.selectedEffort,
              approvalMode: draft?.approvalMode ?? state.approvalMode,
              folder: draft ? draft.folder : state.selectedFolder,
            }
            return {
              drafts: nextDrafts,
              skipFullAccessWarningSessions: nextWarnings,
              sessionSettings: { ...state.sessionSettings, [sessionId]: saved },
            }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.PROMOTE_DRAFT,
        ),

      loadSessionSettings: (sessionId) =>
        set(
          (state) => {
            const saved = state.sessionSettings[sessionId]
            if (saved) {
              return {
                selectedModel: saved.model || getDefaultModelName(state.models),
                selectedEffort: saved.effort,
                approvalMode: saved.approvalMode,
                selectedFolder: saved.folder,
              }
            }
            return {
              selectedModel: getDefaultModelName(state.models),
              selectedEffort: DEFAULT_EFFORT,
              approvalMode: "manual",
              selectedFolder: null,
            }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.LOAD_SESSION,
        ),

      updateSessionSettings: (sessionId, patch) =>
        set(
          (state) => {
            const base: SessionSettings = state.sessionSettings[sessionId] ?? {
              promptText: "",
              images: [],
              segments: [],
              model: state.selectedModel || getDefaultModelName(state.models),
              effort: state.selectedEffort,
              approvalMode: state.approvalMode,
              folder: state.selectedFolder,
            }
            return {
              sessionSettings: {
                ...state.sessionSettings,
                [sessionId]: { ...base, ...patch },
              },
            }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.UPDATE_SESSION,
        ),

      clearSessionSettings: (sessionId) =>
        set(
          (state) => {
            const hasSession = Boolean(state.sessionSettings[sessionId])
            const hasWarning = Boolean(state.skipFullAccessWarningSessions[sessionId])
            if (!hasSession && !hasWarning) return state
            const next = { ...state.sessionSettings }
            delete next[sessionId]
            const nextWarnings = { ...state.skipFullAccessWarningSessions }
            delete nextWarnings[sessionId]
            return { sessionSettings: next, skipFullAccessWarningSessions: nextWarnings }
          },
          false,
          PROMPT_SETTINGS_ACTIONS.CLEAR_SESSION,
        ),

      reset: () =>
        set(
          (state) => ({
            selectedModel: getDefaultModelName(state.models),
            selectedEffort: DEFAULT_EFFORT,
            approvalMode: "manual",
            skipFullAccessWarningSessions: {},
            selectedFolder: null,
            recentFolders: [],
            drafts: {},
            sessionSettings: {},
          }),
          false,
          PROMPT_SETTINGS_ACTIONS.RESET,
        ),
    },
  }),
  {
    name: "ccodex-prompt-settings",
    partialize: (state) => ({
      selectedModel: state.selectedModel,
      selectedEffort: state.selectedEffort,
      approvalMode: state.approvalMode,
      skipFullAccessWarningSessions: state.skipFullAccessWarningSessions,
      selectedFolder: state.selectedFolder,
      recentFolders: state.recentFolders,
    }),
  },
)
