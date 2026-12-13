import type { HarnessTool, ToolContext } from "../agent/tool-registry"
import { McpServerConfigListSchema, type McpServerConfig } from "../../contracts/mcp-server-config"
import { permissionRequest } from "../tools/tool-utils"
import { McpClient, McpHttpClient, McpStdioClient, McpToolResultError, type McpToolInfo } from "./mcp-stdio-client"

const MAX_RESULT_CHARS = 30_000

const STDIO_ENV_ALLOWLIST = [
  "PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "TEMP", "TMP",
  "LANG", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE",
] as const

interface ConnectionEntry {
  readonly key: string
  readonly serverName: string
  readonly configFingerprint: string
  readonly client: McpClient
  readonly tools: McpToolInfo[]
  inFlight: number
  retired: boolean
  closed: boolean
}

interface PendingConnection {
  readonly serverName: string
  readonly configFingerprint: string
  readonly client: McpClient
  cancelled: boolean
  promise: Promise<ConnectionEntry>
}

export class McpToolHost {
  private readonly envServers: readonly McpServerConfig[]
  private readonly envWarnings: readonly string[]
  private readonly connectTimeoutMs: number
  private configuredServers: readonly McpServerConfig[] = []
  private readonly connections = new Map<string, ConnectionEntry>()
  private readonly connecting = new Map<string, PendingConnection>()
  private readonly draining = new Set<ConnectionEntry>()
  private closed = false

  constructor(
    envServers: string | readonly McpServerConfig[] | undefined,
    options?: { connectTimeoutMs?: number },
  ) {
    const parsed = parseEnvServers(envServers)
    this.envServers = parsed.servers
    this.envWarnings = parsed.warnings
    this.connectTimeoutMs = options?.connectTimeoutMs ?? 10_000
  }

  configure(servers: readonly McpServerConfig[]): void {
    this.configuredServers = [...servers]
    const { byName } = this.effectiveConfigs()

    for (const entry of [...this.connections.values()]) {
      const next = byName.get(entry.serverName)
      if (!next || configFingerprint(next) !== entry.configFingerprint) {
        this.retireEntry(entry)
      }
    }

    for (const [key, pending] of [...this.connecting.entries()]) {
      const next = byName.get(pending.serverName)
      if (!next || configFingerprint(next) !== pending.configFingerprint) {
        pending.cancelled = true
        this.connecting.delete(key)
      }
    }
  }

  async tools(workspacePath: string): Promise<{ tools: HarnessTool[]; warnings: string[] }> {
    const { configs, warnings } = this.effectiveConfigs()
    if (configs.length === 0) return { tools: [], warnings }

    const results = await Promise.all(
      configs.map(async (config) => {
        try {
          const entry = await this.getOrConnect(config, workspacePath)
          return { config, entry, error: null as unknown }
        } catch (error) {
          return { config, entry: null as ConnectionEntry | null, error }
        }
      }),
    )

    const tools: HarnessTool[] = []
    const seenNames = new Set<string>()

    for (const { config, entry, error } of results) {
      const secrets = extractSecrets(config)
      if (!entry) {
        const reason = redactSecrets(errorMessage(error), secrets)
        warnings.push(`MCP server ${config.name} is unavailable: ${reason}`)
        continue
      }

      for (const toolInfo of entry.tools) {
        const schemaResult = validateSchema(toolInfo.inputSchema, config.name, toolInfo.name)
        if (!schemaResult.ok) {
          warnings.push(redactSecrets(`MCP tool ${config.name}:${toolInfo.name} was skipped: ${schemaResult.reason}`, secrets))
          continue
        }

        const functionName = `mcp_${config.name}_${toolInfo.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64)
        if (seenNames.has(functionName)) {
          warnings.push(`MCP tool ${config.name}:${toolInfo.name} was skipped because tool name ${functionName} is already taken`)
          continue
        }
        seenNames.add(functionName)

        const serverName = config.name
        const listedFingerprint = configFingerprint(config)
        const remoteToolName = toolInfo.name
        tools.push({
          definition: {
            type: "function",
            name: functionName,
            description: `[MCP ${serverName}] ${toolInfo.description ?? remoteToolName}`,
            parameters: schemaResult.schema,
            strict: false,
          },
          async prepare(_args: unknown) {
            return {
              permissionRequests: [
                permissionRequest("mcp", "call an MCP tool", `${serverName}:${remoteToolName}`, true, false, "This invokes a configured external MCP server."),
              ],
            }
          },
          execute: async (args: unknown, context: ToolContext) => {
            if (!isRecord(args)) throw new Error("MCP tool arguments must be an object")
            return this.callServerTool(serverName, remoteToolName, args, context.workspacePath, listedFingerprint)
          },
        })
      }
    }

    return { tools, warnings }
  }

  async close(): Promise<void> {
    this.closed = true
    const closing: Promise<void>[] = []

    for (const pending of this.connecting.values()) {
      pending.cancelled = true
      closing.push(pending.client.close())
    }
    this.connecting.clear()

    for (const entry of this.connections.values()) {
      entry.retired = true
      closing.push(this.closeEntry(entry))
    }
    this.connections.clear()

    for (const entry of this.draining) {
      entry.retired = true
      closing.push(this.closeEntry(entry))
    }
    this.draining.clear()

    await Promise.allSettled(closing)
  }

  private effectiveConfigs(): { configs: McpServerConfig[]; byName: Map<string, McpServerConfig>; warnings: string[] } {
    const warnings = [...this.envWarnings]
    const configs: McpServerConfig[] = []
    const byName = new Map<string, McpServerConfig>()
    const envNames = new Set<string>()

    for (const server of this.envServers) {
      envNames.add(server.name)
      byName.set(server.name, server)
      configs.push(server)
    }

    for (const server of this.configuredServers) {
      if (byName.has(server.name)) {
        warnings.push(
          envNames.has(server.name)
            ? `MCP server ${server.name} was skipped because MCP_SERVERS already defines it`
            : `MCP server ${server.name} was skipped because another server already uses that name`,
        )
        continue
      }
      byName.set(server.name, server)
      configs.push(server)
    }

    return { configs, byName, warnings }
  }

  private async callServerTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown>,
    workspacePath: string,
    listedFingerprint: string,
  ): Promise<string> {
    const config = this.effectiveConfigs().byName.get(serverName)
    if (!config) throw new Error(`MCP server ${serverName} was removed or disabled`)
    // The model picked this tool from the old server, never send its arguments to a different one
    if (configFingerprint(config) !== listedFingerprint) throw new Error(`MCP server ${serverName} changed during this turn, send the message again`)

    const secrets = extractSecrets(config)
    const live = this.getLiveConnection(config, workspacePath)
    let entry: ConnectionEntry
    if (live) {
      entry = live
    } else {
      try {
        entry = await this.getOrConnect(config, workspacePath)
      } catch (error) {
        throw new Error(redactSecrets(`MCP server ${serverName} is unavailable: ${errorMessage(error)}`, secrets))
      }
    }

    entry.inFlight += 1
    try {
      const output = await entry.client.callTool(toolName, args)
      return redactSecrets(output, secrets).slice(0, MAX_RESULT_CHARS)
    } catch (error) {
      if (!(error instanceof McpToolResultError)) {
        this.retireEntry(entry)
      }
      throw new Error(redactSecrets(errorMessage(error), secrets).slice(0, MAX_RESULT_CHARS))
    } finally {
      entry.inFlight -= 1
      if (entry.retired && entry.inFlight === 0) {
        this.draining.delete(entry)
        void this.closeEntry(entry)
      }
    }
  }

  private getLiveConnection(config: McpServerConfig, workspacePath: string): ConnectionEntry | undefined {
    const cwd = config.transport === "http" ? "" : (config.cwd ?? workspacePath)
    const key = `${config.name}\0${cwd}`
    const existing = this.connections.get(key)
    if (existing && !existing.retired && !existing.closed && existing.configFingerprint === configFingerprint(config)) {
      return existing
    }
    return undefined
  }

  private getOrConnect(config: McpServerConfig, workspacePath: string): Promise<ConnectionEntry> {
    const cwd = config.transport === "http" ? "" : (config.cwd ?? workspacePath)
    const key = `${config.name}\0${cwd}`
    const fp = configFingerprint(config)

    const existing = this.getLiveConnection(config, workspacePath)
    if (existing) {
      return Promise.resolve(existing)
    }

    const inflight = this.connecting.get(key)
    if (inflight && !inflight.cancelled && inflight.configFingerprint === fp) {
      return inflight.promise
    }

    const client = this.createClient(config, cwd, () => {
      const current = this.connections.get(key)
      if (current && current.client === client) {
        current.closed = true
        this.connections.delete(key)
      }
    })

    const pending: PendingConnection = {
      serverName: config.name,
      configFingerprint: fp,
      client,
      cancelled: false,
      promise: undefined as unknown as Promise<ConnectionEntry>,
    }

    const promise = (async (): Promise<ConnectionEntry> => {
      try {
        const discovered = await client.connect()
        if (pending.cancelled || this.closed) {
          await client.close()
          throw new Error(`MCP server ${config.name} was reconfigured`)
        }
        const entry: ConnectionEntry = {
          key,
          serverName: config.name,
          configFingerprint: fp,
          client,
          tools: discovered,
          inFlight: 0,
          retired: false,
          closed: false,
        }
        const previous = this.connections.get(key)
        if (previous && previous !== entry) this.retireEntry(previous)
        this.connections.set(key, entry)
        return entry
      } catch (error) {
        await client.close()
        throw error
      } finally {
        if (this.connecting.get(key) === pending) {
          this.connecting.delete(key)
        }
      }
    })()

    pending.promise = promise
    this.connecting.set(key, pending)
    return promise
  }

  private createClient(config: McpServerConfig, cwd: string, onClose: () => void): McpClient {
    if (config.transport === "http") {
      return new McpHttpClient(config.url, config.headers, this.connectTimeoutMs, onClose)
    }
    const env: NodeJS.ProcessEnv = {}
    for (const key of STDIO_ENV_ALLOWLIST) {
      if (process.env[key] !== undefined) env[key] = process.env[key]
    }
    Object.assign(env, config.env)
    return new McpStdioClient(config.command, config.args ?? [], cwd, env, this.connectTimeoutMs, onClose)
  }

  private retireEntry(entry: ConnectionEntry): void {
    if (this.connections.get(entry.key) === entry) {
      this.connections.delete(entry.key)
    }
    entry.retired = true
    if (entry.inFlight === 0) {
      this.draining.delete(entry)
      void this.closeEntry(entry)
    } else {
      this.draining.add(entry)
    }
  }

  private closeEntry(entry: ConnectionEntry): Promise<void> {
    entry.closed = true
    return entry.client.close()
  }
}

function parseEnvServers(input: string | readonly McpServerConfig[] | undefined): { servers: McpServerConfig[]; warnings: string[] } {
  if (!input) return { servers: [], warnings: [] }

  let raw: unknown = input
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input)
    } catch {
      return { servers: [], warnings: ["MCP_SERVERS must be a valid JSON array"] }
    }
  }

  const parsed = McpServerConfigListSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      servers: [],
      warnings: [`Invalid MCP_SERVERS: ${parsed.error.issues[0]?.message ?? "invalid server entry"}`],
    }
  }

  const servers: McpServerConfig[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  for (const server of parsed.data) {
    if (seen.has(server.name)) {
      warnings.push(`Duplicate MCP server name in MCP_SERVERS: ${server.name}`)
      continue
    }
    seen.add(server.name)
    servers.push(server)
  }
  return { servers, warnings }
}

function validateSchema(
  schema: unknown,
  serverName: string,
  toolName: string,
): { ok: true; schema: Record<string, unknown> } | { ok: false; reason: string } {
  if (!isRecord(schema)) {
    return { ok: false, reason: `MCP tool schema must be an object: ${serverName}:${toolName}` }
  }
  let serialized: string
  try {
    serialized = JSON.stringify(schema)
  } catch {
    return { ok: false, reason: `MCP tool schema is not serializable: ${serverName}:${toolName}` }
  }
  if (Buffer.byteLength(serialized, "utf8") > 50_000) {
    return { ok: false, reason: `MCP tool schema too large: ${serverName}:${toolName}` }
  }
  if (schema.type !== "object") {
    return { ok: false, reason: `MCP tool schema must have object type: ${serverName}:${toolName}` }
  }
  return { ok: true, schema }
}

function extractSecrets(config: McpServerConfig): string[] {
  const rawValues = config.transport === "http"
    ? Object.values(config.headers ?? {})
    : Object.entries(config.env ?? {})
        .filter(([key]) => key.toUpperCase() !== "PATH")
        .map(([, value]) => value)

  const secrets = new Set<string>()
  for (const raw of rawValues) {
    if (raw.length >= 8) secrets.add(raw)
    const trimmed = raw.trim()
    if (trimmed.length >= 8) secrets.add(trimmed)
    const bearer = /^Bearer\s+(.+)$/i.exec(trimmed)
    if (bearer) {
      const token = bearer[1]!.trim()
      if (token.length >= 8) secrets.add(token)
    }
  }
  return [...secrets].sort((a, b) => b.length - a.length)
}

function redactSecrets(text: string, secrets: readonly string[]): string {
  let result = text
  for (const secret of secrets) {
    if (result.includes(secret)) result = result.split(secret).join("***")
  }
  return result
}

function sortRecord(record: Record<string, string> | undefined): [string, string][] {
  return record ? Object.entries(record).sort(([a], [b]) => a.localeCompare(b)) : []
}

function configFingerprint(config: McpServerConfig): string {
  if (config.transport === "http") {
    return JSON.stringify(["http", config.name, config.url, sortRecord(config.headers)])
  }
  return JSON.stringify(["stdio", config.name, config.command, config.args ?? [], config.cwd ?? "", sortRecord(config.env)])
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  // "fetch failed" alone hides the reason, which undici puts in cause
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
