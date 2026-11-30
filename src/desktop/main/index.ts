import { existsSync } from "node:fs"
import { basename, join } from "node:path"
import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { app, BrowserWindow, dialog, ipcMain, nativeImage, powerMonitor, screen, shell, utilityProcess, type NativeImage, type UtilityProcess } from "electron"
import electronUpdater from "electron-updater"
import { HARNESS_COMMAND_TYPES, HARNESS_EVENT_TYPES } from "../../contracts/message-types"
import { PermissionResponseCommandSchema, QuestionResponseCommandSchema } from "../../contracts/commands"
import type { HarnessEvent } from "../../contracts/events"
import { isHarnessCommand } from "../../contracts/guards"
import type { McpListServersParams } from "../../contracts/mcp-registry"
import type { AppUpdaterState } from "../../contracts/updater"
import type { LspServerConfig, LspSettings } from "../../contracts/lsp"
import { AuthCredentialsSchema, AuthRpcRequestSchema, type AuthRpcRequest, type AuthRpcResponse, type AuthState } from "../../contracts/auth"
import { SubmitConsentRequestSchema } from "../../contracts/consents"
import { fetchActiveTerms, fetchConsentStatus, submitConsent } from "../../domain/consents/consents-client"
import { fetchModelCatalog } from "../../domain/model-catalog/model-catalog-client"
import { McpRegistryClient } from "../../domain/mcp-registry/mcp-registry-client"
import { validate } from "../../infrastructure/config/environment"
import { LSP_SERVER_CATALOG } from "../../domain/lsp/lsp-registry"
import { LspSettingsStore } from "./lsp-settings-store"
import { IPC_CHANNELS } from "../constants/ipcChannels"
import { AuthService, AuthServiceError } from "./auth-service"
import { AuthSessionStore } from "./auth-session-store"
import { getSystemDispatcher } from "../../infrastructure/http/system-ca"
import { BackendHttpClient } from "../../infrastructure/http/backend-http-client"
import { registerIpcHandler, setLogForwarder, type ForwardedLogEntry } from "../../infrastructure/logging/logger"
import { createSession, deleteSession, isSessionInAssignedProject, listProjects, listSessions, renameSession, searchSidebar, syncProjects } from "./project-session-store"
import { PROJECT_SYNC_INTERVAL_MS } from "../constants/projectSync"
import { migrate, openDb, type Db } from "../../infrastructure/db/sqlite"
import { fetchProjects } from "../../domain/projects/projects-client"
import type { ProjectsListResult, RemovedProject } from "../../contracts/projects"

getSystemDispatcher()

const MAX_LOGS_PER_CATEGORY = 300
const logHistory: ForwardedLogEntry[] = []

function appendBoundedLog<T extends { category: "api" | "ipc" }>(list: T[], entry: T): T[] {
    let categoryCount = 0
    const next: T[] = [entry]
    categoryCount += 1
    for (const item of list) {
        if (item.category === entry.category) {
            if (categoryCount >= MAX_LOGS_PER_CATEGORY) continue
            categoryCount += 1
        }
        next.push(item)
    }
    return next
}

setLogForwarder((entry) => {
    const updated = appendBoundedLog(logHistory, entry)
    logHistory.splice(0, logHistory.length, ...updated)
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
            win.webContents.send(IPC_CHANNELS.APP_LOG_EVENT, entry)
        }
    }
})

const { autoUpdater } = electronUpdater

let logWindow: BrowserWindow | null = null
let harnessProcess: UtilityProcess | null = null
let lspSettingsStore: LspSettingsStore | null = null
let authService: AuthService | null = null
const envConfig = validate(process.env)
const mcpRegistryClient = new McpRegistryClient({
    baseUrl: envConfig.MCP_REGISTRY_BASE_URL,
    apiVersion: envConfig.MCP_REGISTRY_API_VERSION,
})

function getLspSettingsStore(): LspSettingsStore {
    if (!lspSettingsStore) throw new Error("LSP settings are not ready")
    return lspSettingsStore
}

function getAuthService(): AuthService {
    if (!authService) throw new Error("Authentication service is not ready")
    return authService
}

function isTrustedAuthSender(event: Electron.IpcMainInvokeEvent): boolean {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) return false
    if (process.env.ELECTRON_RENDERER_URL) {
        try {
            return new URL(event.senderFrame.url).origin === new URL(process.env.ELECTRON_RENDERER_URL).origin
        } catch {
            return false
        }
    }
    return event.senderFrame.url === new URL("../renderer/index.html", import.meta.url).href
}

function broadcastAuthState(state: AuthState) {
    for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(IPC_CHANNELS.AUTH_STATE, state)
    }
}

async function handleHarnessAuthRequest(process: UtilityProcess, value: unknown) {
    const parsed = AuthRpcRequestSchema.safeParse(value)
    if (!parsed.success) return false
    const request: AuthRpcRequest = parsed.data
    try {
        let response: AuthRpcResponse
        switch (request.type) {
            case "auth.rpc.get-access-token":
                response = {
                    type: "auth.rpc.access-token",
                    requestId: request.requestId,
                    accessToken: await getAuthService().getAccessToken(),
                }
                break
            case "auth.rpc.refresh":
                response = {
                    type: "auth.rpc.access-token",
                    requestId: request.requestId,
                    accessToken: await getAuthService().refreshAccessToken(),
                }
                break
            case "auth.rpc.expire-session":
                await getAuthService().expireSession()
                response = { type: "auth.rpc.result", requestId: request.requestId }
                break
            default:
                return assertNever(request)
        }
        process.postMessage(response)
    } catch (error) {
        if (error instanceof AuthServiceError && error.code === "unauthenticated") {
            broadcastAuthState({ authenticated: false, username: null })
        }
        process.postMessage({
            type: "auth.rpc.error",
            requestId: request.requestId,
            code: error instanceof AuthServiceError && error.code === "unauthenticated"
                ? "unauthenticated"
                : "request-failed",
            message: error instanceof Error ? error.message : "Authentication request failed",
        } satisfies AuthRpcResponse)
    }
    return true
}

let db: Db | null = null
let projectsHttp: BackendHttpClient | null = null

function getDb(): Db {
    if (!db) throw new Error("Database is not ready")
    return db
}

function closeDb() {
    db?.close()
    db = null
}

// One job for every trigger: sign-in (projects:list, after login or a restored session), every
// PROJECT_SYNC_INTERVAL_MS after it, and wake from sleep when a run was missed
let projectSync: { syncedAt: number | null; error: string | null } = { syncedAt: null, error: null }
let projectSyncRun: Promise<void> | null = null
let projectSyncTimer: NodeJS.Timeout | null = null
let projectSyncDueAt = 0

function syncProjectsInBackground(): Promise<void> {
    return projectSyncRun ??= (async () => {
        let removed: RemovedProject[] = []
        try {
            // Signed out is not a sync error, the next login triggers a sync
            if (!(await getAuthService().getAuthState()).authenticated) return
            removed = syncProjects(getDb(), await fetchProjects(getProjectsHttp()))
            projectSync = { syncedAt: Date.now(), error: null }
        } catch (cause) {
            projectSync = { ...projectSync, error: cause instanceof Error ? cause.message : String(cause) }
        } finally {
            projectSyncRun = null
        }
        // The DB is closed when a sync finishes during quit
        if (db) broadcastProjects(removed)
    })()
}

// Starts a new period, so sign-in resets the clock
function scheduleProjectSync() {
    // No new round after quit closed the DB
    if (!db) return
    if (projectSyncTimer) clearTimeout(projectSyncTimer)
    projectSyncDueAt = Date.now() + PROJECT_SYNC_INTERVAL_MS
    projectSyncTimer = setTimeout(() => {
        void syncProjectsInBackground().finally(scheduleProjectSync)
    }, PROJECT_SYNC_INTERVAL_MS)
}

// Timers can stall while the machine sleeps, run a missed sync on wake
function resumeProjectSync() {
    if (!projectSyncTimer || Date.now() < projectSyncDueAt) return
    void syncProjectsInBackground().finally(scheduleProjectSync)
}

function getProjectsHttp(): BackendHttpClient {
    if (!projectsHttp) throw new Error("Projects client is not ready")
    return projectsHttp
}

function projectsListResult(removedProjects: RemovedProject[] = []): ProjectsListResult {
    return { projects: listProjects(getDb()), ...projectSync, removedProjects }
}

// shortcut: a removal found while no window is open (macOS, all windows closed) is not shown, persist a flag if that matters
function broadcastProjects(removed: RemovedProject[]) {
    const result = projectsListResult(removed)
    for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(IPC_CHANNELS.PROJECTS_CHANGED, result)
    }
}

function requireTrustedSender(event: Electron.IpcMainInvokeEvent) {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted IPC sender")
}

// Returns the cached list at once, the fresh list arrives as projects:changed
registerIpcHandler(ipcMain, IPC_CHANNELS.PROJECTS_LIST, async (event) => {
    requireTrustedSender(event)
    void syncProjectsInBackground()
    // The workspace calls this once per sign-in, the periodic sync counts from here
    scheduleProjectSync()
    return projectsListResult()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SESSIONS_LIST, async (event, projectId: unknown) => {
    requireTrustedSender(event)
    return listSessions(getDb(), requireText(projectId, "projectId"))
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SESSIONS_CREATE, async (event, projectId: unknown, title: unknown) => {
    requireTrustedSender(event)
    return createSession(getDb(), requireText(projectId, "projectId"), app.getPath("home"), requireText(title, "title"))
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SESSIONS_RENAME, async (event, sessionId: unknown, title: unknown) => {
    requireTrustedSender(event)
    renameSession(getDb(), requireText(sessionId, "sessionId"), requireText(title, "title"))
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SESSIONS_DELETE, async (event, sessionId: unknown) => {
    requireTrustedSender(event)
    deleteSession(getDb(), requireText(sessionId, "sessionId"))
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SIDEBAR_SEARCH, async (event, query: unknown) => {
    requireTrustedSender(event)
    return searchSidebar(getDb(), requireText(query, "query"))
})
registerIpcHandler(ipcMain, IPC_CHANNELS.DEBUG_OPEN_LOG_WINDOW, async (event) => {
    requireTrustedSender(event)
    openLogWindow()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.DEBUG_GET_LOG_HISTORY, async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error("Untrusted IPC sender")
    return logHistory
})
registerIpcHandler(ipcMain, IPC_CHANNELS.DEBUG_CLEAR_LOGS, async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error("Untrusted IPC sender")
    logHistory.length = 0
})

// Renderer input is untrusted, reject empty values before writing
function requireText(value: unknown, name: string): string {
    if (typeof value !== "string" || !value.trim()) throw new Error(`${name} must be a non-empty string`)
    return value.trim()
}

function broadcastUpdaterState(state: AppUpdaterState) {
    for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(IPC_CHANNELS.UPDATER_STATUS, state)
    }
}

function setupAutoUpdater() {
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true

    autoUpdater.on("checking-for-update", () => {
        broadcastUpdaterState({ status: "checking" })
    })
    autoUpdater.on("update-available", (info) => {
        broadcastUpdaterState({
            status: "available",
            version: info.version,
            releaseDate: info.releaseDate,
        })
    })
    autoUpdater.on("update-not-available", (info) => {
        broadcastUpdaterState({
            status: "not-available",
            version: info?.version,
        })
    })
    autoUpdater.on("download-progress", (progress) => {
        broadcastUpdaterState({
            status: "downloading",
            percent: Math.round(progress.percent),
            transferred: progress.transferred,
            total: progress.total,
        })
    })
    autoUpdater.on("update-downloaded", (info) => {
        broadcastUpdaterState({
            status: "downloaded",
            version: info.version,
        })
    })
    autoUpdater.on("error", (err) => {
        broadcastUpdaterState({
            status: "error",
            message: err instanceof Error ? err.message : String(err),
        })
    })
}

function startHarnessProcess(): UtilityProcess {
    const entryPath = fileURLToPath(new URL("./harness-server.js", import.meta.url))
    const process = utilityProcess.fork(entryPath, [], {
        serviceName: "Ccodex Harness",
    })
    harnessProcess = process
    process.on("message", (event: unknown) => {
        if (AuthRpcRequestSchema.safeParse(event).success) {
            void handleHarnessAuthRequest(process, event)
            return
        }
        for (const window of BrowserWindow.getAllWindows()) {
            window.webContents.send(IPC_CHANNELS.HARNESS_EVENT, event as HarnessEvent)
        }
    })
    process.on("exit", () => {
        if (harnessProcess === process) harnessProcess = null
    })
    return process
}

function stopHarnessProcess() {
    const process = harnessProcess
    harnessProcess = null
    process?.kill()
}

function isCurrentHarnessProcess(candidate: UtilityProcess) {
    return harnessProcess === candidate
}

async function ensureHarnessProcess() {
    if (harnessProcess) return
    const process = startHarnessProcess()

    let initialLspServers: LspServerConfig[] = []
    try {
        initialLspServers = await getLspSettingsStore().harnessConfigs()
    } catch (error) {
        console.error("Could not load saved LSP settings; starting without language servers.", error)
    }
    if (isCurrentHarnessProcess(process)) {
        process.postMessage({ type: HARNESS_COMMAND_TYPES.LSP_CONFIGURE, servers: initialLspServers })
    }
}

function forwardHarnessCommand(command: unknown) {
    if (!harnessProcess) return
    harnessProcess.postMessage(command)
}

ipcMain.on(IPC_CHANNELS.HARNESS_COMMAND, (event, command: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || !isHarnessCommand(command) || command.type === HARNESS_COMMAND_TYPES.PERMISSION_RESPOND || command.type === HARNESS_COMMAND_TYPES.QUESTION_RESPOND || command.type === HARNESS_COMMAND_TYPES.LSP_CONFIGURE) return
    if (!harnessProcess) throw new Error("Harness process is not running")
    if (command.type === HARNESS_COMMAND_TYPES.CHAT_SUBMIT && !(db && isSessionInAssignedProject(db, command.sessionId))) {
        // Same started + failed pair the harness emits, so the chat shows the prompt with the error
        const { requestId, sessionId, prompt } = command
        event.sender.send(IPC_CHANNELS.HARNESS_EVENT, { type: HARNESS_EVENT_TYPES.CHAT_STARTED, requestId, sessionId, prompt } satisfies HarnessEvent)
        event.sender.send(IPC_CHANNELS.HARNESS_EVENT, { type: HARNESS_EVENT_TYPES.CHAT_FAILED, requestId, sessionId, message: "You no longer have access to this project" } satisfies HarnessEvent)
        return
    }
    forwardHarnessCommand(command)
})
ipcMain.on(IPC_CHANNELS.PERMISSION_RESPONSE, (event, response: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return
    const payload = response && typeof response === "object" && !Array.isArray(response) ? response : {}
    const parsed = PermissionResponseCommandSchema.safeParse({ ...payload, type: HARNESS_COMMAND_TYPES.PERMISSION_RESPOND })
    if (!parsed.success) return
    forwardHarnessCommand(parsed.data)
})
ipcMain.on(IPC_CHANNELS.QUESTION_RESPONSE, (event, response: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return
    const payload = response && typeof response === "object" && !Array.isArray(response) ? response : {}
    const parsed = QuestionResponseCommandSchema.safeParse({ ...payload, type: HARNESS_COMMAND_TYPES.QUESTION_RESPOND })
    if (!parsed.success) return
    forwardHarnessCommand(parsed.data)
})


function getWindowIcon(): NativeImage | undefined {
    const candidates = [
        join(process.cwd(), "build", "cmc_logo.ico"),
        join(app.getAppPath(), "build", "cmc_logo.ico"),
        fileURLToPath(new URL("../../build/cmc_logo.ico", import.meta.url)),
    ]
    const iconPath = candidates.find((candidate) => existsSync(candidate))
    if (!iconPath) return undefined
    const image = nativeImage.createFromPath(iconPath)
    return image.isEmpty() ? undefined : image
}

function createWindow() {
    const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize
    const width = Math.max(1100, Math.min(1440, Math.round(screenWidth * 0.8)))
    const height = Math.max(720, Math.min(920, Math.round(screenHeight * 0.85)))
    const icon = getWindowIcon()
    const window = new BrowserWindow({
        width,
        height,
        minWidth: 960,
        minHeight: 600,
        frame: false,
        title: "C-CodeX Desktop",
        ...(icon ? { icon } : {}),
        autoHideMenuBar: true,
        backgroundColor: "#0c0c0d",
        webPreferences: {
            preload: fileURLToPath(new URL("../preload/index.cjs", import.meta.url)),
            contextIsolation: true,
            nodeIntegration: false,
        }
    })
    if (icon) {
        window.setIcon(icon)
    }
    window.on("closed", () => {
        if (logWindow && !logWindow.isDestroyed()) {
            logWindow.close()
        }
    })
    window.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith("http:") || url.startsWith("https:") || url.startsWith("mailto:")) {
            void shell.openExternal(url)
        }
        return { action: "deny" }
    })
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
        void window.loadURL(rendererUrl)
        return
    }
    void window.loadFile(fileURLToPath(new URL("../renderer/index.html", import.meta.url)))
}

function openLogWindow() {
    if (envConfig.APP_ENV === "prod") return
    if (logWindow && !logWindow.isDestroyed()) {
        if (logWindow.isMinimized()) logWindow.restore()
        logWindow.focus()
        return
    }
    const icon = getWindowIcon()
    const child = new BrowserWindow({
        width: 980,
        height: 700,
        minWidth: 720,
        minHeight: 480,
        title: "C-CodeX Runtime Debug Logs",
        ...(icon ? { icon } : {}),
        autoHideMenuBar: true,
        backgroundColor: "#0c0c0d",
        webPreferences: {
            preload: fileURLToPath(new URL("../preload/index.cjs", import.meta.url)),
            contextIsolation: true,
            nodeIntegration: false,
        },
    })
    logWindow = child
    if (icon) {
        child.setIcon(icon)
    }
    child.on("closed", () => {
        if (logWindow === child) logWindow = null
    })
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
        const url = new URL(rendererUrl)
        url.searchParams.set("view", "logs")
        void child.loadURL(url.toString())
        return
    }
    void child.loadFile(fileURLToPath(new URL("../renderer/index.html", import.meta.url)), {
        query: { view: "logs" },
    })
}
ipcMain.on(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
})
ipcMain.on(IPC_CHANNELS.WINDOW_MAXIMIZE, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) {
        win.unmaximize()
    } else {
        win.maximize()
    }
})
ipcMain.on(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.SELECT_FOLDER, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = win
        ? await dialog.showOpenDialog(win, { properties: ["openDirectory"] })
        : await dialog.showOpenDialog({ properties: ["openDirectory"] })
    if (result.canceled || !result.filePaths[0]) {
        return null
    }
    const folderPath = result.filePaths[0]
    return {
        name: basename(folderPath) || folderPath,
        path: folderPath,
    }
})
registerIpcHandler(ipcMain, IPC_CHANNELS.AUTH_GET_STATE, async (event) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted authentication request")
    return await getAuthService().getAuthState()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.AUTH_LOGIN, async (event, value: unknown) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted authentication request")
    const parsed = AuthCredentialsSchema.safeParse(value)
    if (!parsed.success) throw new Error("Username and password are required")
    const state = await getAuthService().login(parsed.data.username, parsed.data.password)
    broadcastAuthState(state)
    return state
}, { logArgs: false })
registerIpcHandler(ipcMain, IPC_CHANNELS.AUTH_LOGOUT, async (event) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted authentication request")
    return await getAuthService().logout()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.CONSENTS_GET_STATUS, async (event, language?: unknown) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted consent request")
    const resolvedLanguage = typeof language === "string" && language.trim() ? language.trim() : "en"
    return await fetchConsentStatus(getProjectsHttp(), resolvedLanguage)
})
registerIpcHandler(
    ipcMain,
    IPC_CHANNELS.CONSENTS_GET_ACTIVE_TERMS,
    async (event, params?: { language?: string; type?: "mandatory" | "optional" }) => {
        if (!isTrustedAuthSender(event)) throw new Error("Untrusted consent request")
        return await fetchActiveTerms(getProjectsHttp(), params ?? {})
    },
)
registerIpcHandler(ipcMain, IPC_CHANNELS.CONSENTS_SUBMIT, async (event, value: unknown) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted consent request")
    const parsed = SubmitConsentRequestSchema.safeParse(value)
    if (!parsed.success) throw new Error("Invalid consent payload")
    return await submitConsent(getProjectsHttp(), parsed.data)
})
registerIpcHandler(ipcMain, IPC_CHANNELS.MCP_LIST_SERVERS, async (_event, params?: McpListServersParams) => {
    return await mcpRegistryClient.listServers(params ?? {})
})
registerIpcHandler(
    ipcMain,
    IPC_CHANNELS.MCP_GET_SERVER_VERSION,
    async (_event, payload: { serverName: string; version?: string }) => {
        return await mcpRegistryClient.getServerVersion(payload.serverName, payload.version ?? "latest")
    },
)
registerIpcHandler(ipcMain, IPC_CHANNELS.MODEL_CATALOG_LIST, async (event) => {
    if (!isTrustedAuthSender(event)) throw new Error("Untrusted model catalog request")
    return await fetchModelCatalog(getProjectsHttp())
})
registerIpcHandler(ipcMain, IPC_CHANNELS.LSP_LIST_SERVERS, async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return []
    return await getLspSettingsStore().list()
})
registerIpcHandler(ipcMain, IPC_CHANNELS.LSP_RESCAN_SERVERS, async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return []
    const statuses = await getLspSettingsStore().rescan()
    const servers = await getLspSettingsStore().harnessConfigs()
    forwardHarnessCommand({ type: HARNESS_COMMAND_TYPES.LSP_CONFIGURE, servers })
    return statuses
})
registerIpcHandler(ipcMain, IPC_CHANNELS.LSP_SAVE_SETTINGS, async (event, settings: LspSettings) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error("Untrusted LSP settings request")
    const store = getLspSettingsStore()
    const statuses = await store.save(settings)
    const servers = await store.harnessConfigs()
    forwardHarnessCommand({ type: HARNESS_COMMAND_TYPES.LSP_CONFIGURE, servers })
    return statuses
})
registerIpcHandler(ipcMain, IPC_CHANNELS.LSP_OPEN_GUIDE, async (event, serverId: string) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return { opened: false }
    const server = LSP_SERVER_CATALOG.find((item) => item.id === serverId)
    if (!server) return { opened: false }
    await shell.openExternal(server.guideUrl)
    return { opened: true }
})
registerIpcHandler(ipcMain, IPC_CHANNELS.UPDATER_CHECK, async () => {
    if (!app.isPackaged) {
        return { status: "available", version: "1.2.0" } satisfies AppUpdaterState
    }
    const result = await autoUpdater.checkForUpdates()
    return {
        status: result?.updateInfo ? "available" : "not-available",
        version: result?.updateInfo?.version ?? app.getVersion(),
    } satisfies AppUpdaterState
})
registerIpcHandler(ipcMain, IPC_CHANNELS.UPDATER_START, async () => {
    if (!app.isPackaged) {
        broadcastUpdaterState({ status: "downloading", percent: 45, transferred: 38, total: 84 })
        setTimeout(() => {
            broadcastUpdaterState({ status: "downloaded", version: "1.2.0" })
        }, 600)
        return { started: true }
    }
    await autoUpdater.downloadUpdate()
    return { started: true }
})
ipcMain.on(IPC_CHANNELS.UPDATER_INSTALL, () => {
    if (app.isPackaged) {
        autoUpdater.quitAndInstall()
    }
})

app.whenReady().then(async () => {
    const ccodexDirectory = join(app.getPath("home"), ".ccodex")
    await mkdir(ccodexDirectory, { recursive: true })
    lspSettingsStore = new LspSettingsStore(ccodexDirectory, process.env, process.platform, app.getPath("home"))
    authService = new AuthService(
        new AuthSessionStore(ccodexDirectory),
        () => broadcastAuthState({ authenticated: false, username: null }),
        envConfig.BACKEND_HOST,
    )
    projectsHttp = new BackendHttpClient(envConfig.BACKEND_HOST, authService)
    db = openDb(ccodexDirectory)
    migrate(db)
    powerMonitor.on("resume", resumeProjectSync)
    setupAutoUpdater()
    await ensureHarnessProcess()
    createWindow()
    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            void ensureHarnessProcess().then(createWindow)
        }
    })
})
app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        stopHarnessProcess()
        app.quit()
    }
})
app.on("before-quit", () => {
    stopHarnessProcess()
    if (projectSyncTimer) clearTimeout(projectSyncTimer)
    closeDb()
})

function assertNever(value: never): never {
    throw new Error(`Unhandled auth RPC request: ${JSON.stringify(value)}`)
}
