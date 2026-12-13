import { contextBridge, ipcRenderer, webUtils } from "electron"
import type { HarnessCommand } from "../../contracts/commands"
import type { HarnessEvent } from "../../contracts/events"
import type { McpConnectorItem, McpListServersParams, McpListServersResponse } from "../../contracts/mcp-registry"
import type { McpConnection, McpConnectionInput } from "../../contracts/mcp-connections"
import type { AppUpdaterState } from "../../contracts/updater"
import type { LspServerStatus, LspSettings } from "../../contracts/lsp"
import type { AuthState } from "../../contracts/auth"
import type {
  ActiveTerm,
  ConsentRecord,
  ConsentStatusData,
  SubmitConsentRequest,
} from "../../contracts/consents"
import { IPC_CHANNELS } from "../constants/ipcChannels"
import type { ProjectsListResult, SessionRow, SidebarSearchResult } from "../../contracts/projects"
import type { ModelCatalogResult } from "../../contracts/model-catalog"
import type { OpenMediaPathResult, SessionHistoryTurn } from "../../contracts/session-history"

async function invokeChannel<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("ccodex:ipc-error", {
          detail: { channel, message },
        }),
      )
    }
    throw error
  }
}

contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_MINIMIZE),
  maximizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_MAXIMIZE),
  closeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_CLOSE),
  isWindowMaximized: (): Promise<boolean> => invokeChannel(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
  subscribeWindowMaximized: (listener: (isMaximized: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => listener(isMaximized)
    ipcRenderer.on(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, handler)
  },
  selectFolder: (): Promise<{ name: string; path: string } | null> =>
    invokeChannel(IPC_CHANNELS.SELECT_FOLDER),
  selectFiles: (): Promise<string[]> =>
    invokeChannel(IPC_CHANNELS.SELECT_FILES),
  readImageFile: (
    filePath: string,
    workspacePath?: string | null,
  ): Promise<{ name: string; mimeType: string; dataUrl: string } | null> =>
    invokeChannel(IPC_CHANNELS.READ_IMAGE_FILE, filePath, workspacePath ?? null),
  saveImage: (
    src: string,
    name?: string,
  ): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> =>
    invokeChannel(IPC_CHANNELS.SAVE_IMAGE, src, name),
  getHomeFolder: (): Promise<{ name: string; path: string }> =>
    invokeChannel(IPC_CHANNELS.GET_HOME_FOLDER),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  getAuthState: (): Promise<AuthState> => invokeChannel(IPC_CHANNELS.AUTH_GET_STATE),
  login: (username: string, password: string): Promise<AuthState> =>
    invokeChannel(IPC_CHANNELS.AUTH_LOGIN, { username, password }),
  logout: (options?: { force?: boolean }): Promise<{ remoteLogoutSucceeded: boolean }> =>
    invokeChannel(IPC_CHANNELS.AUTH_LOGOUT, options),
  getConsentStatus: (language = "en"): Promise<ConsentStatusData> =>
    invokeChannel(IPC_CHANNELS.CONSENTS_GET_STATUS, language),
  getActiveTerms: (params?: { language?: string; type?: "mandatory" | "optional" }): Promise<ActiveTerm[]> =>
    invokeChannel(IPC_CHANNELS.CONSENTS_GET_ACTIVE_TERMS, params),
  submitConsent: (payload: SubmitConsentRequest): Promise<ConsentRecord> =>
    invokeChannel(IPC_CHANNELS.CONSENTS_SUBMIT, payload),
  subscribeAuthState: (listener: (state: AuthState) => void): (() => void) => {
    const handler = (_ipcEvent: Electron.IpcRendererEvent, state: AuthState) => listener(state)
    ipcRenderer.on(IPC_CHANNELS.AUTH_STATE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.AUTH_STATE, handler)
  },
  listMcpServers: (params?: McpListServersParams): Promise<McpListServersResponse> =>
    invokeChannel(IPC_CHANNELS.MCP_LIST_SERVERS, params),
  getMcpServerVersion: (serverName: string, version?: string): Promise<McpConnectorItem> =>
    invokeChannel(IPC_CHANNELS.MCP_GET_SERVER_VERSION, { serverName, version }),
  listMcpConnections: (): Promise<McpConnection[]> =>
    invokeChannel(IPC_CHANNELS.MCP_CONNECTIONS_LIST),
  saveMcpConnection: (input: McpConnectionInput): Promise<McpConnection[] | null> =>
    invokeChannel(IPC_CHANNELS.MCP_CONNECTIONS_SAVE, input),
  removeMcpConnection: (id: number): Promise<McpConnection[]> =>
    invokeChannel(IPC_CHANNELS.MCP_CONNECTIONS_REMOVE, id),
  setMcpConnectionEnabled: (id: number, enabled: boolean): Promise<McpConnection[]> =>
    invokeChannel(IPC_CHANNELS.MCP_CONNECTIONS_SET_ENABLED, id, enabled),
  listLspServers: (): Promise<LspServerStatus[]> =>
    invokeChannel(IPC_CHANNELS.LSP_LIST_SERVERS),
  rescanLspServers: (): Promise<LspServerStatus[]> =>
    invokeChannel(IPC_CHANNELS.LSP_RESCAN_SERVERS),
  saveLspSettings: (settings: LspSettings): Promise<LspServerStatus[]> =>
    invokeChannel(IPC_CHANNELS.LSP_SAVE_SETTINGS, settings),
  openLspGuide: (serverId: string): Promise<{ opened: boolean }> =>
    invokeChannel(IPC_CHANNELS.LSP_OPEN_GUIDE, serverId),
  checkForUpdates: (): Promise<AppUpdaterState> =>
    invokeChannel(IPC_CHANNELS.UPDATER_CHECK),
  startUpdateDownload: (): Promise<{ started: boolean }> =>
    invokeChannel(IPC_CHANNELS.UPDATER_START),
  installDownloadedUpdate: (): void =>
    ipcRenderer.send(IPC_CHANNELS.UPDATER_INSTALL),
  subscribeUpdaterStatus: (listener: (state: AppUpdaterState) => void): (() => void) => {
    const handler = (_ipcEvent: Electron.IpcRendererEvent, state: AppUpdaterState) => listener(state)
    ipcRenderer.on(IPC_CHANNELS.UPDATER_STATUS, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.UPDATER_STATUS, handler)
  },
  sendHarnessCommand: (command: HarnessCommand): void =>
    ipcRenderer.send(IPC_CHANNELS.HARNESS_COMMAND, command),
  respondToPermission: (permissionRequestId: string, decision: "allow" | "deny"): void =>
    ipcRenderer.send(IPC_CHANNELS.PERMISSION_RESPONSE, { permissionRequestId, decision }),
  respondToQuestion: (questionRequestId: string, answer: string): void =>
    ipcRenderer.send(IPC_CHANNELS.QUESTION_RESPONSE, { questionRequestId, answer }),
  listProjects: (): Promise<ProjectsListResult> =>
    invokeChannel(IPC_CHANNELS.PROJECTS_LIST),
  listModelCatalog: (): Promise<ModelCatalogResult> =>
    invokeChannel(IPC_CHANNELS.MODEL_CATALOG_LIST),
  listSessions: (projectId: string): Promise<SessionRow[]> =>
    invokeChannel(IPC_CHANNELS.SESSIONS_LIST, projectId),
  createSession: (projectId: string, title: string): Promise<SessionRow> =>
    invokeChannel(IPC_CHANNELS.SESSIONS_CREATE, projectId, title),
  renameSession: (sessionId: string, title: string): Promise<void> =>
    invokeChannel(IPC_CHANNELS.SESSIONS_RENAME, sessionId, title),
  deleteSession: (sessionId: string): Promise<void> =>
    invokeChannel(IPC_CHANNELS.SESSIONS_DELETE, sessionId),
  listSessionHistory: (sessionId: string): Promise<SessionHistoryTurn[]> =>
    invokeChannel(IPC_CHANNELS.SESSIONS_HISTORY, sessionId),
  openMediaPath: (filePath: string): Promise<OpenMediaPathResult> =>
    invokeChannel(IPC_CHANNELS.MEDIA_OPEN_PATH, filePath),
  openLocalFile: (filePath: string, workspacePath?: string | null): Promise<OpenMediaPathResult | { ok: true; revealed: true }> =>
    invokeChannel(IPC_CHANNELS.SHELL_OPEN_LOCAL_FILE, filePath, workspacePath ?? null),
  searchWorkspaceFiles: (workspacePath: string, query: string): Promise<Array<{ path: string; name: string; dir: string }>> =>
    invokeChannel(IPC_CHANNELS.WORKSPACE_SEARCH_FILES, workspacePath, query),
  listWorkspaceEntries: (
    workspacePath: string,
    subDir?: string,
  ): Promise<Array<{ path: string; name: string; dir: string; kind: "file" | "folder"; mtimeMs: number }>> =>
    invokeChannel(IPC_CHANNELS.WORKSPACE_LIST_ENTRIES, workspacePath, subDir ?? ""),
  searchSidebar: (query: string): Promise<SidebarSearchResult> =>
    invokeChannel(IPC_CHANNELS.SIDEBAR_SEARCH, query),
  subscribeProjectsChanged: (listener: (result: ProjectsListResult) => void): (() => void) => {
    const handler = (_ipcEvent: Electron.IpcRendererEvent, result: ProjectsListResult) => listener(result)
    ipcRenderer.on(IPC_CHANNELS.PROJECTS_CHANGED, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PROJECTS_CHANGED, handler)
  },
  subscribeHarnessEvents: (listener: (event: HarnessEvent) => void): (() => void) => {
    const handler = (_ipcEvent: Electron.IpcRendererEvent, event: HarnessEvent) => listener(event)
    ipcRenderer.on(IPC_CHANNELS.HARNESS_EVENT, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.HARNESS_EVENT, handler)
  },
  subscribeLogEvents: (
    listener: (entry: {
      category: "api" | "ipc"
      level: "info" | "error"
      env: string
      message: string
      meta?: unknown
    }) => void,
  ): (() => void) => {
    const handler = (
      _ipcEvent: Electron.IpcRendererEvent,
      entry: {
        category: "api" | "ipc"
        level: "info" | "error"
        env: string
        message: string
        meta?: unknown
      },
    ) => listener(entry)
    ipcRenderer.on(IPC_CHANNELS.APP_LOG_EVENT, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.APP_LOG_EVENT, handler)
  },
  openLogWindow: (): Promise<void> => invokeChannel(IPC_CHANNELS.DEBUG_OPEN_LOG_WINDOW),
  getLogHistory: (): Promise<
    Array<{
      category: "api" | "ipc"
      level: "info" | "error"
      env: string
      message: string
      meta?: unknown
    }>
  > => invokeChannel(IPC_CHANNELS.DEBUG_GET_LOG_HISTORY),
  clearLogHistory: (): Promise<void> => invokeChannel(IPC_CHANNELS.DEBUG_CLEAR_LOGS),
})
