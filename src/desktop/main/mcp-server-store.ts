import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { z } from "zod"
import {
  McpConnectionInputSchema,
  type McpConnection,
  type McpConnectionInput,
} from "../../contracts/mcp-connections"
import { McpServerConfigSchema, type McpServerConfig } from "../../contracts/mcp-server-config"
import type { Db } from "../../infrastructure/db/sqlite"

export interface McpSecretCipher {
  encrypt(text: string): Promise<Buffer>
  decrypt(data: Buffer): Promise<string>
}

interface McpServerRow {
  id: number
  name: string
  display_name: string
  transport: "stdio" | "http"
  config_json: string
  secret_refs_json: string
  enabled: number
}

interface StoredStdioConfig {
  command: string
  args: string[]
  registryName?: string
}

interface StoredHttpConfig {
  url: string
  registryName?: string
}

const SecretsFileSchema = z.record(z.string(), z.record(z.string(), z.string()))
type SecretsMap = Record<string, Record<string, string>>

const REENTER_SECRETS_MESSAGE = "Enter the secret values again after changing the command or URL"

export class McpServerStore {
  private readonly secretsPath: string
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly db: Db,
    accountDir: string,
    private readonly cipher: McpSecretCipher,
    private readonly executionPath: () => Promise<string>,
  ) {
    this.secretsPath = join(accountDir, "mcp-secrets.bin")
  }

  list(): McpConnection[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, display_name, transport, config_json, secret_refs_json, enabled FROM mcp_servers WHERE transport IN ('stdio', 'http') ORDER BY id ASC",
      )
      .all() as McpServerRow[]
    return rows.map((row) => rowToConnection(row))
  }

  async save(
    rawInput: McpConnectionInput,
    confirmStdio: (command: string, args: string[]) => Promise<boolean>,
  ): Promise<McpConnection[] | null> {
    const parsed = McpConnectionInputSchema.safeParse(rawInput)
    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? "Invalid MCP connection")
    }
    const input = parsed.data

    let needsConfirm = input.transport === "stdio"
    if (input.id !== undefined) {
      const existing = this.getRow(input.id)
      if (!existing) throw new Error("MCP connection not found")
      const existingConnection = rowToConnection(existing)
      const destinationChanged = hasDestinationChanged(existingConnection, input)
      if (input.secrets === undefined && destinationChanged && existingConnection.secretNames.length > 0) {
        throw new Error(REENTER_SECRETS_MESSAGE)
      }
      needsConfirm = input.transport === "stdio" && (
        existingConnection.transport !== "stdio"
        || existingConnection.command !== input.command
        || !sameStringArray(existingConnection.args ?? [], input.args)
      )
    }

    if (needsConfirm && input.transport === "stdio") {
      const allowed = await confirmStdio(input.command, input.args)
      if (!allowed) return null
    }

    return this.serializeWrite(async () => {
      if (input.id === undefined) {
        return this.insertRow(input)
      }
      return this.updateRow(input.id, input, needsConfirm)
    })
  }

  remove(id: number): Promise<McpConnection[]> {
    return this.serializeWrite(async () => {
      if (!this.getRow(id)) throw new Error("MCP connection not found")
      this.db.transaction(() => {
        this.db.prepare("DELETE FROM mcp_servers WHERE id = ? AND transport IN ('stdio', 'http')").run(id)
      }).immediate()

      try {
        const { exists, data } = await this.readSecretsFile()
        const key = String(id)
        const storedKeys = Object.keys(data).filter((stored) => stored === key || stored.startsWith(`${key}:`))
        if (exists && storedKeys.length > 0) {
          for (const stored of storedKeys) delete data[stored]
          await this.writeSecretsFile(data)
        }
      } catch {
        // Never silently overwrite an unreadable secrets file during removal
      }
      return this.list()
    })
  }

  setEnabled(id: number, enabled: boolean): McpConnection[] {
    if (!this.getRow(id)) throw new Error("MCP connection not found")
    this.db.transaction(() => {
      this.db.prepare("UPDATE mcp_servers SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id)
    }).immediate()
    return this.list()
  }

  harnessConfigs(): Promise<McpServerConfig[]> {
    return this.serializeWrite(() => this.readHarnessConfigs())
  }

  private async readHarnessConfigs(): Promise<McpServerConfig[]> {
    const rows = this.db
      .prepare(
        "SELECT id, name, display_name, transport, config_json, secret_refs_json, enabled FROM mcp_servers WHERE enabled = 1 AND transport IN ('stdio', 'http') ORDER BY id ASC",
      )
      .all() as McpServerRow[]
    if (rows.length === 0) return []

    let secretsMap: SecretsMap | null = null
    try {
      secretsMap = (await this.readSecretsFile()).data
    } catch {
      // Leave secretsMap null so secret-bearing servers are omitted rather than passed without secrets
    }

    const hasStdio = rows.some((row) => row.transport === "stdio")
    const pathValue = hasStdio ? await this.executionPath() : ""
    const configs: McpServerConfig[] = []

    for (const row of rows) {
      const connection = rowToConnection(row)
      const resolvedSecrets: Record<string, string> = {}

      if (connection.secretNames.length > 0) {
        if (!secretsMap) continue
        const rowSecrets = secretsMap[storedSecretKey(row)]
        if (!rowSecrets) continue
        let missing = false
        for (const name of connection.secretNames) {
          if (typeof rowSecrets[name] !== "string") {
            missing = true
            break
          }
          resolvedSecrets[name] = rowSecrets[name]
        }
        if (missing) continue
      }

      const candidate: McpServerConfig = connection.transport === "http"
        ? {
            transport: "http",
            name: connection.name,
            url: connection.url ?? "",
            ...(Object.keys(resolvedSecrets).length > 0 ? { headers: resolvedSecrets } : {}),
          }
        : {
            transport: "stdio",
            name: connection.name,
            command: connection.command ?? "",
            args: connection.args ?? [],
            env: { PATH: pathValue, ...resolvedSecrets },
          }

      const validated = McpServerConfigSchema.safeParse(candidate)
      if (validated.success) configs.push(validated.data)
    }

    return configs
  }

  private async insertRow(input: McpConnectionInput): Promise<McpConnection[]> {
    // Verify existing secrets file is readable before inserting so an unreadable file never gets overwritten
    const { exists, data } = await this.readSecretsFile()
    const secretNames = Object.keys(input.secrets ?? {})
    const configJson = serializeConfig(input)
    const secretRefsJson = JSON.stringify(secretNames)

    let insertedId = 0
    this.db.transaction(() => {
      const existingNames = new Set(
        (this.db.prepare("SELECT name FROM mcp_servers").all() as Array<{ name: string }>).map((row) => row.name),
      )
      const uniqueName = deriveUniqueName(input.displayName, existingNames)
      const info = this.db
        .prepare(
          "INSERT INTO mcp_servers (name, display_name, transport, config_json, secret_refs_json, enabled) VALUES (?, ?, ?, ?, ?, 1)",
        )
        .run(uniqueName, input.displayName, input.transport, configJson, secretRefsJson)
      insertedId = Number(info.lastInsertRowid)
    }).immediate()

    const key = String(insertedId)
    const hasNewSecrets = secretNames.length > 0
    const staleKeys = Object.keys(data).filter((stored) => stored === key || stored.startsWith(`${key}:`))
    const hadStaleSecrets = exists && staleKeys.length > 0

    if (hasNewSecrets || hadStaleSecrets) {
      try {
        const nextMap: SecretsMap = { ...data }
        for (const staleKey of staleKeys) delete nextMap[staleKey]
        if (hasNewSecrets && input.secrets) nextMap[key] = { ...input.secrets }
        await this.writeSecretsFile(nextMap)
      } catch (error) {
        this.db.transaction(() => {
          this.db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(insertedId)
        }).immediate()
        throw error
      }
    }

    return this.list()
  }

  private async updateRow(id: number, input: McpConnectionInput, confirmed: boolean): Promise<McpConnection[]> {
    const existing = this.getRow(id)
    if (!existing) throw new Error("MCP connection not found")
    const existingConnection = rowToConnection(existing)
    const destinationChanged = hasDestinationChanged(existingConnection, input)
    if (input.secrets === undefined && destinationChanged && existingConnection.secretNames.length > 0) {
      throw new Error(REENTER_SECRETS_MESSAGE)
    }

    if (input.transport === "stdio" && destinationChanged && !confirmed) {
      throw new Error("The saved command changed while editing. Reopen the connector and try again")
    }

    let secretKey = storedSecretKey(existing)
    let secretRefsJson = existing.secret_refs_json
    let retiredSecrets: SecretsMap | undefined

    if (input.secrets !== undefined) {
      const { data } = await this.readSecretsFile()
      const secretNames = Object.keys(input.secrets)
      secretRefsJson = JSON.stringify(secretNames)
      const retiredKeys = Object.keys(data).filter((key) => key === String(id) || key.startsWith(`${id}:`))
      if (secretNames.length > 0) {
        // Keep the current values readable until SQLite switches to the new key
        const nextKey = `${id}:${randomUUID()}`
        data[nextKey] = { ...input.secrets }
        await this.writeSecretsFile(data)
        secretKey = nextKey
      } else {
        secretKey = String(id)
      }
      if (retiredKeys.length > 0) {
        for (const key of retiredKeys) delete data[key]
        retiredSecrets = data
      }
    }

    const configJson = serializeConfig(input, secretKey === String(id) ? undefined : secretKey)

    this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE mcp_servers SET display_name = ?, transport = ?, config_json = ?, secret_refs_json = ? WHERE id = ?",
        )
        .run(input.displayName, input.transport, configJson, secretRefsJson, id)
    }).immediate()

    if (retiredSecrets) {
      try {
        await this.writeSecretsFile(retiredSecrets)
      } catch {
        // The committed row cannot resolve retired keys
      }
    }

    return this.list()
  }

  private getRow(id: number): McpServerRow | undefined {
    return this.db
      .prepare(
        "SELECT id, name, display_name, transport, config_json, secret_refs_json, enabled FROM mcp_servers WHERE id = ? AND transport IN ('stdio', 'http')",
      )
      .get(id) as McpServerRow | undefined
  }

  private async readSecretsFile(): Promise<{ exists: boolean; data: SecretsMap }> {
    let ciphertext: Buffer
    try {
      ciphertext = await readFile(this.secretsPath)
    } catch (error) {
      if (isMissingFile(error)) return { exists: false, data: {} }
      throw error
    }

    let decrypted: string
    try {
      decrypted = await this.cipher.decrypt(ciphertext)
    } catch (error) {
      throw new Error(`Saved MCP secrets are unreadable: ${error instanceof Error ? error.message : String(error)}`)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(decrypted)
    } catch {
      throw new Error("Saved MCP secrets are unreadable")
    }

    const validated = SecretsFileSchema.safeParse(parsed)
    if (!validated.success) throw new Error("Saved MCP secrets are invalid")
    return { exists: true, data: validated.data }
  }

  private async writeSecretsFile(data: SecretsMap): Promise<void> {
    const encrypted = await this.cipher.encrypt(JSON.stringify(data))
    await mkdir(dirname(this.secretsPath), { recursive: true })
    const temporaryPath = `${this.secretsPath}.tmp`
    await writeFile(temporaryPath, encrypted, { mode: 0o600 })
    await rename(temporaryPath, this.secretsPath)
  }

  private serializeWrite<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(operation)
    this.writeQueue = run.then(() => undefined, () => undefined)
    return run
  }
}

function storedSecretKey(row: McpServerRow): string {
  const { secretKey } = JSON.parse(row.config_json) as { secretKey?: unknown }
  return typeof secretKey === "string" && secretKey.startsWith(`${row.id}:`) ? secretKey : String(row.id)
}

function serializeConfig(input: McpConnectionInput, secretKey?: string): string {
  if (input.transport === "http") {
    const config = {
      secretKey,
      url: input.url,
      ...(input.registryName ? { registryName: input.registryName } : {}),
    }
    return JSON.stringify(config)
  }
  const config = {
    secretKey,
    command: input.command,
    args: input.args,
    ...(input.registryName ? { registryName: input.registryName } : {}),
  }
  return JSON.stringify(config)
}

function rowToConnection(row: McpServerRow): McpConnection {
  const config = JSON.parse(row.config_json) as Partial<StoredStdioConfig & StoredHttpConfig>
  const rawRefs = JSON.parse(row.secret_refs_json) as unknown
  const secretNames = Array.isArray(rawRefs) ? rawRefs.filter((v): v is string => typeof v === "string") : []
  const base = {
    id: row.id,
    name: row.name,
    displayName: row.display_name,
    secretNames,
    enabled: row.enabled === 1,
    ...(typeof config.registryName === "string" && config.registryName ? { registryName: config.registryName } : {}),
  }
  if (row.transport === "http") {
    return {
      ...base,
      transport: "http",
      url: typeof config.url === "string" ? config.url : "",
    }
  }
  return {
    ...base,
    transport: "stdio",
    command: typeof config.command === "string" ? config.command : "",
    args: Array.isArray(config.args) ? config.args.filter((v): v is string => typeof v === "string") : [],
  }
}

function deriveUniqueName(displayName: string, existingNames: ReadonlySet<string>): string {
  let base = displayName
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
  if (!base) base = "server"
  base = base.slice(0, 32).replace(/_+$/g, "") || "server"

  if (!existingNames.has(base)) return base
  for (let suffix = 2; ; suffix += 1) {
    const tag = `-${suffix}`
    const prefix = base.slice(0, 32 - tag.length).replace(/_+$/g, "") || "s"
    const candidate = `${prefix}${tag}`
    if (!existingNames.has(candidate)) return candidate
  }
}

function hasDestinationChanged(existing: McpConnection, input: McpConnectionInput): boolean {
  if (existing.transport !== input.transport) return true
  if (input.transport === "http") return existing.url !== input.url
  return existing.command !== input.command || !sameStringArray(existing.args ?? [], input.args)
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT"
}
