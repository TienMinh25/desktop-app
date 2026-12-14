// Global app-level stores
export { useAuthStore } from "./app/auth.store"
export {
  useDebugLogStore,
  getAppEnvironment,
  isDebugLogViewerEnabled,
  type DebugLogCategory,
  type DebugLogEntry,
  type DebugLogLevel,
} from "./app/debug-log.store"
export { useLayoutStore } from "./app/layout.store"
export { useThemeStore, type Theme } from "./app/theme.store"
export { useToastStore, toast, type ToastItem, type ToastType } from "./app/toast.store"

// Workspace feature stores
export {
  useChatStore,
  resolveHistoryTurns,
  type QueuedPromptItem,
  type TurnState,
  type RetiredTurnExtras,
} from "./workspace/chat.store"
export { useCustomizeStore, type CustomizeTab } from "./workspace/customize.store"
export {
  useProjectStore,
  newestFirst,
  type ChatSession,
  type ProjectItem,
} from "./workspace/project.store"
export {
  usePromptSettingsStore,
  MODEL_CATALOG_ERROR_MESSAGE,
  getDefaultModelName,
  getPromptSendBlockedReason,
  type FolderItem,
  type ProjectDraft,
  type PastedTextChip,
  type PromptSegment,
  type SessionSettings,
} from "./workspace/prompt-settings.store"
