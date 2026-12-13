/// <reference types="vite/client" />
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
import type { ProjectsListResult, SessionRow, SidebarSearchResult } from "../../contracts/projects"
import type { ModelCatalogResult } from "../../contracts/model-catalog"
import type { OpenMediaPathResult, SessionHistoryTurn } from "../../contracts/session-history"

declare global {
  interface SelectedFolderInfo {
    name: string
    path: string
  }

  interface DesktopBridge {
    platform?: string
    minimizeWindow: () => void
    maximizeWindow: () => void
    closeWindow: () => void
    isWindowMaximized?: () => Promise<boolean>
    subscribeWindowMaximized?: (listener: (isMaximized: boolean) => void) => () => void
    selectFolder: () => Promise<SelectedFolderInfo | null>
    selectFiles?: () => Promise<string[]>
    readImageFile?: (
      filePath: string,
      workspacePath?: string | null,
    ) => Promise<{ name: string; mimeType: string; dataUrl: string } | null>
    saveImage?: (
      src: string,
      name?: string,
    ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>
    getHomeFolder?: () => Promise<SelectedFolderInfo>
    getPathForFile?: (file: File) => string
    getAuthState: () => Promise<AuthState>
    login: (username: string, password: string) => Promise<AuthState>
    logout: (options?: { force?: boolean }) => Promise<{ remoteLogoutSucceeded: boolean }>
    getConsentStatus: (language?: string) => Promise<ConsentStatusData>
    getActiveTerms: (params?: { language?: string; type?: "mandatory" | "optional" }) => Promise<ActiveTerm[]>
    submitConsent: (payload: SubmitConsentRequest) => Promise<ConsentRecord>
    subscribeAuthState: (listener: (state: AuthState) => void) => () => void
    listMcpServers: (params?: McpListServersParams) => Promise<McpListServersResponse>
    getMcpServerVersion: (serverName: string, version?: string) => Promise<McpConnectorItem>
    listMcpConnections: () => Promise<McpConnection[]>
    saveMcpConnection: (input: McpConnectionInput) => Promise<McpConnection[] | null>
    removeMcpConnection: (id: number) => Promise<McpConnection[]>
    setMcpConnectionEnabled: (id: number, enabled: boolean) => Promise<McpConnection[]>
    listLspServers: () => Promise<LspServerStatus[]>
    rescanLspServers: () => Promise<LspServerStatus[]>
    saveLspSettings: (settings: LspSettings) => Promise<LspServerStatus[]>
    openLspGuide: (serverId: string) => Promise<{ opened: boolean }>
    checkForUpdates: () => Promise<AppUpdaterState>
    startUpdateDownload: () => Promise<{ started: boolean }>
    installDownloadedUpdate: () => void
    subscribeUpdaterStatus: (listener: (state: AppUpdaterState) => void) => () => void
    sendHarnessCommand: (command: HarnessCommand) => void
    respondToPermission: (permissionRequestId: string, decision: "allow" | "deny") => void
    respondToQuestion: (questionRequestId: string, answer: string) => void
    subscribeHarnessEvents: (listener: (event: HarnessEvent) => void) => () => void
    subscribeLogEvents?: (
      listener: (entry: {
        category: "api" | "ipc"
        level: "info" | "error"
        env: string
        message: string
        meta?: unknown
      }) => void,
    ) => () => void
    listProjects: () => Promise<ProjectsListResult>
    listModelCatalog: () => Promise<ModelCatalogResult>
    subscribeProjectsChanged: (listener: (result: ProjectsListResult) => void) => () => void
    listSessions: (projectId: string) => Promise<SessionRow[]>
    createSession: (projectId: string, title: string) => Promise<SessionRow>
    renameSession: (sessionId: string, title: string) => Promise<void>
    deleteSession: (sessionId: string) => Promise<void>
    listSessionHistory: (sessionId: string) => Promise<SessionHistoryTurn[]>
    openMediaPath: (filePath: string) => Promise<OpenMediaPathResult>
    openLocalFile: (filePath: string, workspacePath?: string | null) => Promise<OpenMediaPathResult | { ok: true; revealed: true }>
    searchWorkspaceFiles: (workspacePath: string, query: string) => Promise<Array<{ path: string; name: string; dir: string }>>
    listWorkspaceEntries: (
      workspacePath: string,
      subDir?: string,
    ) => Promise<Array<{ path: string; name: string; dir: string; kind: "file" | "folder"; mtimeMs: number }>>
    searchSidebar: (query: string) => Promise<SidebarSearchResult>
    openLogWindow: () => Promise<void>
    getLogHistory: () => Promise<
      Array<{
        category: "api" | "ipc"
        level: "info" | "error"
        env: string
        message: string
        meta?: unknown
      }>
    >
    clearLogHistory: () => Promise<void>
  }

  interface Window {
    desktop: DesktopBridge
    showDirectoryPicker?: () => Promise<{ name: string }>
  }
}

export {}
