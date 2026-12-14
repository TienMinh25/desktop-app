import { createHash } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, unlink } from "node:fs/promises"
import { basename, join } from "node:path"
import { spawn } from "node:child_process"
import { app, BrowserWindow, session, shell } from "electron"
import type { AppUpdaterState } from "../../contracts/updater"
import { normalizeSharePointFeedUrl } from "../../infrastructure/config/environment"

export { normalizeSharePointFeedUrl }

const SHAREPOINT_PARTITION = "persist:sharepoint-updater"
const AUTH_HOSTS = ["login.microsoftonline.com", "login.live.com", "login.windows.net", "sts.", "authenticate.aspx"]

declare const __APP_VERSION__: string | undefined

function getCurrentAppVersion(): string {
  if (app.isPackaged) return app.getVersion()
  return typeof __APP_VERSION__ !== "undefined" && __APP_VERSION__ ? __APP_VERSION__ : app.getVersion()
}

export interface LatestYmlInfo {
  version: string
  path: string
  sha512?: string
  releaseDate?: string
}

/** Parses standard electron-builder `latest.yml` fields without external YAML dependencies. */
export function parseLatestYml(raw: string): LatestYmlInfo | null {
  const version = /^version:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim()
  const filePath =
    /^path:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim() ??
    /^\s*-\s*url:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim()
  if (!version || !filePath) return null

  const sha512 =
    /^sha512:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim() ??
    /^\s*sha512:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim()
  const releaseDate = /^releaseDate:\s*['"]?([^'"\r\n]+)['"]?/m.exec(raw)?.[1]?.trim()

  return { version, path: filePath, sha512, releaseDate }
}

/** Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]!
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da - db
  }
  return 0
}

function isAuthRedirect(url: string, contentType: string | null): boolean {
  const lowerUrl = url.toLowerCase()
  if (AUTH_HOSTS.some((host) => lowerUrl.includes(host))) return true
  if (contentType && contentType.toLowerCase().includes("text/html")) return true
  return false
}

function getCachedInstallerPath(fileName: string): string {
  return join(app.getPath("temp"), "ccodex-updates", basename(fileName))
}

async function isCachedInstallerValid(filePath: string, expectedSha512?: string): Promise<boolean> {
  if (!expectedSha512) return false
  try {
    const actualSha512 = await new Promise<string>((resolve, reject) => {
      const hash = createHash("sha512")
      const stream = createReadStream(filePath)
      stream.on("data", (chunk) => hash.update(chunk))
      stream.on("end", () => resolve(hash.digest("base64")))
      stream.on("error", reject)
    })
    return actualSha512 === expectedSha512
  } catch {
    return false
  }
}

function buildSharePointFileUrl(baseFeedUrl: string, fileName: string): string {
  const cleanBase = normalizeSharePointFeedUrl(baseFeedUrl)
  const encodedFile = fileName
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")
  return `${cleanBase}/${encodedFile}`
}

export class SharePointUpdater {
  private latestInfo: LatestYmlInfo | null = null
  private downloadedPath: string | null = null
  private authPromise: Promise<void> | null = null

  constructor(
    private readonly getFeedUrl: () => string,
    private readonly onStatus: (state: AppUpdaterState) => void,
  ) {}

  private getSession() {
    return session.fromPartition(SHAREPOINT_PARTITION)
  }

  private promptSharePointLogin(targetUrl: string): Promise<void> {
    if (this.authPromise) return this.authPromise

    this.authPromise = new Promise<void>((resolve, reject) => {
      const feedOrigin = new URL(targetUrl).origin
      const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const authWin = new BrowserWindow({
        width: 520,
        height: 680,
        parent,
        modal: Boolean(parent),
        autoHideMenuBar: true,
        title: "Sign in to SharePoint — C-CodeX Update",
        webPreferences: {
          partition: SHAREPOINT_PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })

      let settled = false
      const finish = (err?: Error) => {
        if (settled) return
        settled = true
        this.authPromise = null
        if (!authWin.isDestroyed()) authWin.close()
        if (err) reject(err)
        else resolve()
      }

      const checkReady = async (navUrl: string) => {
        if (!navUrl.startsWith(feedOrigin) || isAuthRedirect(navUrl, null) || navUrl.includes("/_forms/")) {
          return
        }
        const cookies = await this.getSession().cookies.get({ url: feedOrigin }).catch(() => [])
        const hasAuthCookie = cookies.some(
          (c) => c.name === "FedAuth" || c.name === "rtFa" || c.name === "SPOIDCRL",
        )
        if (hasAuthCookie || navUrl.startsWith(targetUrl)) {
          finish()
        }
      }

      authWin.webContents.on("did-navigate", (_event, url) => {
        void checkReady(url)
      })
      authWin.webContents.on("did-finish-load", () => {
        void checkReady(authWin.webContents.getURL())
      })
      authWin.on("closed", () => finish(new Error("SharePoint sign-in was cancelled.")))
      void authWin.loadURL(targetUrl)
    })

    return this.authPromise
  }

  private async fetchAuthenticated(url: string): Promise<Response> {
    const spSession = this.getSession()
    const feedUrl = normalizeSharePointFeedUrl(this.getFeedUrl())

    const existingCookies = await spSession.cookies.get({ url: feedUrl })
    const hasAuthCookie = existingCookies.some(
      (cookie) => cookie.name === "FedAuth" || cookie.name === "rtFa" || cookie.name === "SPOIDCRL",
    )
    if (!hasAuthCookie) {
      await this.promptSharePointLogin(feedUrl)
    }

    let response = await spSession.fetch(url, { redirect: "follow" })
    const contentType = response.headers.get("content-type")

    if (
      response.status === 401 ||
      response.status === 403 ||
      isAuthRedirect(response.url, contentType)
    ) {
      await this.promptSharePointLogin(feedUrl)
      response = await spSession.fetch(url, { redirect: "follow" })
    }

    if (!response.ok) {
      throw new Error(`SharePoint request failed (${response.status} ${response.statusText})`)
    }
    if (isAuthRedirect(response.url, response.headers.get("content-type"))) {
      throw new Error(
        "SharePoint returned HTML instead of the update file. Check sign-in or verify latest.yml exists in the folder.",
      )
    }
    return response
  }

  /**
   * Silently checks SharePoint for a newer version when SharePoint auth cookies already exist.
   * Never opens a login window or emits error states.
   */
  async checkForUpdatesSilently(): Promise<AppUpdaterState | null> {
    try {
      const spSession = this.getSession()
      const feedUrl = normalizeSharePointFeedUrl(this.getFeedUrl())
      const existingCookies = await spSession.cookies.get({ url: feedUrl })
      const hasAuthCookie = existingCookies.some(
        (cookie) => cookie.name === "FedAuth" || cookie.name === "rtFa" || cookie.name === "SPOIDCRL",
      )
      if (!hasAuthCookie) return null

      const ymlUrl = buildSharePointFileUrl(feedUrl, "latest.yml")
      const response = await spSession.fetch(ymlUrl, {
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok || isAuthRedirect(response.url, response.headers.get("content-type"))) {
        return null
      }
      const parsed = parseLatestYml(await response.text())
      if (!parsed) return null

      this.latestInfo = parsed
      const currentVersion = getCurrentAppVersion()
      if (compareSemver(parsed.version, currentVersion) > 0) {
        const cachedPath = getCachedInstallerPath(parsed.path)
        if (await isCachedInstallerValid(cachedPath, parsed.sha512)) {
          this.downloadedPath = cachedPath
          return { status: "downloaded", version: parsed.version }
        }
        return { status: "available", version: parsed.version, releaseDate: parsed.releaseDate }
      }
      return { status: "not-available", version: currentVersion }
    } catch {
      return null
    }
  }

  async checkForUpdates(): Promise<AppUpdaterState> {
    this.onStatus({ status: "checking" })
    try {
      const ymlUrl = buildSharePointFileUrl(this.getFeedUrl(), "latest.yml")
      const response = await this.fetchAuthenticated(ymlUrl)
      const rawYml = await response.text()
      const parsed = parseLatestYml(rawYml)
      if (!parsed) {
        throw new Error("Invalid latest.yml format on SharePoint.")
      }

      this.latestInfo = parsed
      const currentVersion = getCurrentAppVersion()
      let state: AppUpdaterState
      if (compareSemver(parsed.version, currentVersion) > 0) {
        const cachedPath = getCachedInstallerPath(parsed.path)
        if (await isCachedInstallerValid(cachedPath, parsed.sha512)) {
          this.downloadedPath = cachedPath
          state = { status: "downloaded", version: parsed.version }
        } else {
          state = { status: "available", version: parsed.version, releaseDate: parsed.releaseDate }
        }
      } else {
        state = { status: "not-available", version: currentVersion }
      }

      this.onStatus(state)
      return state
    } catch (error) {
      const state: AppUpdaterState = {
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      }
      this.onStatus(state)
      return state
    }
  }

  async downloadUpdate(): Promise<void> {
    if (!this.latestInfo) {
      const checked = await this.checkForUpdates()
      if (checked.status !== "available") return
    }
    const info = this.latestInfo
    if (!info) return

    const fileUrl = buildSharePointFileUrl(this.getFeedUrl(), info.path)
    const updateDir = join(app.getPath("temp"), "ccodex-updates")
    await mkdir(updateDir, { recursive: true })
    const targetPath = getCachedInstallerPath(info.path)

    if (await isCachedInstallerValid(targetPath, info.sha512)) {
      this.downloadedPath = targetPath
      this.onStatus({ status: "downloaded", version: info.version })
      return
    }

    try {
      const response = await this.fetchAuthenticated(fileUrl)
      if (!response.body) throw new Error("Empty installer response from SharePoint.")

      const total = Number.parseInt(response.headers.get("content-length") ?? "0", 10) || 0
      let transferred = 0
      const hash = createHash("sha512")
      const writer = createWriteStream(targetPath)
      const reader = response.body.getReader()

      this.onStatus({ status: "downloading", percent: 0, transferred: 0, total })

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue

        transferred += value.byteLength
        hash.update(value)
        await new Promise<void>((resolve, reject) => {
          writer.write(value, (err) => (err ? reject(err) : resolve()))
        })

        const percent = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 50
        this.onStatus({ status: "downloading", percent, transferred, total })
      }

      await new Promise<void>((resolve, reject) => {
        writer.end((err?: Error | null) => (err ? reject(err) : resolve()))
      })

      if (info.sha512) {
        const actualSha512 = hash.digest("base64")
        if (actualSha512 !== info.sha512) {
          await unlink(targetPath).catch(() => {})
          throw new Error("Downloaded installer checksum mismatch.")
        }
      }

      this.downloadedPath = targetPath
      this.onStatus({ status: "downloaded", version: info.version })
    } catch (error) {
      await unlink(targetPath).catch(() => {})
      this.onStatus({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  installUpdate(): void {
    const installerPath = this.downloadedPath
    if (!installerPath) return

    if (process.platform === "win32") {
      const child = spawn(installerPath, ["--updated", "/S", "--force-run"], {
        detached: true,
        stdio: "ignore",
      })
      child.unref()
      app.quit()
      return
    }

    void shell.openPath(installerPath)
    app.quit()
  }
}
