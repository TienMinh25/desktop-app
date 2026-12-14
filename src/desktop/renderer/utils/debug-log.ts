import { DEBUG_LOG_CONFIG } from "../constants"
import {
  useAuthStore,
  useChatStore,
  useCustomizeStore,
  useProjectStore,
  usePromptSettingsStore,
  useThemeStore,
  useToastStore,
  type DebugLogEntry,
} from "../stores"

export interface StoreSnapshotItem {
  name: string
  summary: string
  data: Record<string, unknown>
}

export function isImportantLog(entry: DebugLogEntry): boolean {
  if (entry.category === "api" || entry.level === "error") return true
  return !DEBUG_LOG_CONFIG.NOISY_IPC_CHANNELS.some((channel) => entry.message.includes(channel))
}

export function stripStoreFunctions(value: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([key, val]) => key !== "actions" && typeof val !== "function",
    ),
  )
}

export function buildLocalStoreSnapshots(): StoreSnapshotItem[] {
  const auth = useAuthStore.getState()
  const theme = useThemeStore.getState()
  const toast = useToastStore.getState()
  const project = useProjectStore.getState()
  const chat = useChatStore.getState()
  const promptSettings = usePromptSettingsStore.getState()
  const customize = useCustomizeStore.getState()

  return [
    {
      name: "AuthStore",
      summary: auth.authState?.authenticated
        ? `signed in: ${auth.authState.username ?? ""}`
        : "signed out",
      data: stripStoreFunctions(auth),
    },
    {
      name: "ProjectStore",
      summary: `${project.assignedProjects.length} projects · ${project.sessions.length} sessions`,
      data: stripStoreFunctions(project),
    },
    {
      name: "ChatStore",
      summary: `${Object.keys(chat.turns).length} active turns`,
      data: stripStoreFunctions(chat),
    },
    {
      name: "PromptSettingsStore",
      summary: `${promptSettings.selectedModel} · ${promptSettings.selectedEffort} · ${promptSettings.approvalMode}`,
      data: stripStoreFunctions(promptSettings),
    },
    {
      name: "CustomizeStore",
      summary: `${customize.isOpen ? `open (${customize.initialTab})` : "closed"} · LSP=${String(customize.hasEnabledLspServer)}`,
      data: stripStoreFunctions(customize),
    },
    {
      name: "ThemeStore",
      summary: theme.theme,
      data: stripStoreFunctions(theme),
    },
    {
      name: "ToastStore",
      summary: toast.activeToast ? `${toast.activeToast.type}: ${toast.activeToast.message}` : "idle",
      data: stripStoreFunctions(toast),
    },
  ]
}

export type LogBadgeTone = "req" | "res" | "ipc-req" | "err" | "api" | "ipc"

export interface LogRowViewModel {
  badgeLabel: string
  badgeTone: LogBadgeTone
  method?: string
  primaryText: string
  tooltip?: string
  suffix?: string
}

const API_LOG_PATTERN = /^\[[^\]]+\]\s+\[[^\]]+\]\s+\[API\s+(->|<-|!!)\]\s+([A-Z]+)\s+(\S+)(?:\s+(.*))?$/
const IPC_LOG_PATTERN = /^\[[^\]]+\]\s+\[[^\]]+\]\s+\[IPC\s+(->|<-|!!)\]\s+(\S+)(?:\s+(.*))?$/

function shortenApiUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const cleanPath = parsed.pathname.replace(/^\/api\/v[12](?=\/)/, "") || "/"
    if (!parsed.search) return cleanPath
    const full = `${cleanPath}${parsed.search}`
    return full.length <= 42 ? full : `${cleanPath}?…`
  } catch {
    return rawUrl
  }
}

/** Parses an API or IPC log entry into a flat view model for rendering. */
export function resolveLogRowView(entry: DebugLogEntry): LogRowViewModel {
  if (entry.category === "api") {
    const match = API_LOG_PATTERN.exec(entry.message)
    const arrow = match?.[1]
    const method = match?.[2]
    const fullUrl = match?.[3]
    const suffix = match?.[4]
    if (arrow && method && fullUrl) {
      const isError = entry.level === "error" || arrow === "!!"
      const badgeTone: LogBadgeTone = arrow === "->" ? "req" : isError ? "err" : "res"
      const badgeLabel = arrow === "->" ? "REQ" : arrow === "<-" ? "RES" : "ERR"
      return {
        badgeLabel,
        badgeTone,
        method,
        primaryText: shortenApiUrl(fullUrl),
        tooltip: fullUrl,
        suffix: suffix || undefined,
      }
    }
    return { badgeLabel: "API", badgeTone: "api", primaryText: entry.message }
  }

  const match = IPC_LOG_PATTERN.exec(entry.message)
  const arrow = match?.[1]
  const channel = match?.[2]
  const suffix = match?.[3]
  if (arrow && channel) {
    const isError = entry.level === "error" || arrow === "!!"
    const badgeTone: LogBadgeTone = arrow === "->" ? "ipc-req" : isError ? "err" : "res"
    const badgeLabel = arrow === "->" ? "IPC REQ" : arrow === "<-" ? "IPC RES" : "IPC ERR"
    return {
      badgeLabel,
      badgeTone,
      primaryText: channel,
      suffix: suffix || undefined,
    }
  }
  return { badgeLabel: "IPC", badgeTone: "ipc", primaryText: entry.message }
}

export function safeJsonStringify(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return String(value ?? "")
  }
}

export function formatMetaForDisplay(meta: unknown): string {
  if (typeof meta !== "string") {
    return JSON.stringify(meta, null, 2)
  }
  const trimmed = meta.trim()
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2)
    } catch {
      // Truncated or non-JSON string; fall through to raw display
    }
  }
  return meta
}

export function extractApiHeaders(meta: unknown): Record<string, unknown> | null {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null
  const headers = (meta as Record<string, unknown>).headers
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return null
  const entries = Object.entries(headers as Record<string, unknown>).filter(
    ([, val]) => val !== undefined && val !== null && val !== "",
  )
  if (entries.length === 0) return null
  return Object.fromEntries(entries)
}

export function formatLogEntryText(item: DebugLogEntry): string {
  const metaStr =
    item.meta !== undefined
      ? `\n${typeof item.meta === "string" ? item.meta : JSON.stringify(item.meta, null, 2)}`
      : ""
  return `${item.timestamp} [${item.category.toUpperCase()}] ${item.message}${metaStr}`
}
