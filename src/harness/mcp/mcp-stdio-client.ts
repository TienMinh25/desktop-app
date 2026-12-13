import { Client, StreamableHTTPClientTransport, type FetchLike, type Transport } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici"
import { getSystemDispatcher } from "../../infrastructure/http/system-ca"

export interface McpToolInfo {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
}

/** Raised when the MCP server returns a structured isError tool result (not a transport failure). */
export class McpToolResultError extends Error {}

const systemCaFetch: FetchLike = (url, init) => {
  const headers = init?.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init?.headers
  return undiciFetch(url, {
    ...(init as UndiciRequestInit | undefined),
    ...(headers !== undefined ? { headers: headers as UndiciRequestInit["headers"] } : {}),
    dispatcher: getSystemDispatcher(),
  }) as unknown as Promise<Response>
}

export class McpClient {
  private readonly client = new Client(
    { name: "desktop-coding-harness", version: "0.1.0" },
    { versionNegotiation: { mode: "legacy" } },
  )
  private connected = false
  private closePromise?: Promise<void>

  constructor(
    private readonly transport: Transport,
    private readonly connectTimeoutMs = 10_000,
    onClose?: () => void,
  ) {
    this.client.onclose = () => {
      this.connected = false
      onClose?.()
    }
  }

  async connect(): Promise<McpToolInfo[]> {
    const startedAt = Date.now()
    await this.client.connect(this.transport, { timeout: this.connectTimeoutMs })
    this.connected = true
    const remaining = Math.max(250, this.connectTimeoutMs - (Date.now() - startedAt))
    const result = await this.client.listTools({}, { timeout: Math.min(30_000, remaining) })
    return result.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description === undefined ? {} : { description: tool.description }),
      inputSchema: tool.inputSchema as Record<string, unknown>,
    }))
  }

  async callTool(name: string, argumentsValue: Record<string, unknown>): Promise<string> {
    if (!this.connected) throw new Error("MCP process is not running")
    const result = await this.client.callTool({ name, arguments: argumentsValue }, { timeout: 30_000 })
    const content = Array.isArray(result.content) ? result.content : []
    const text = content
      .filter((item): item is { type: "text"; text: string } => (
        typeof item === "object"
        && item !== null
        && "type" in item
        && item.type === "text"
        && "text" in item
        && typeof item.text === "string"
      ))
      .map((item) => item.text)
      .join("\n")
      .slice(0, 30_000)
    if (result.isError) throw new McpToolResultError(text || `MCP tool ${name} failed`)
    return text || JSON.stringify(result).slice(0, 30_000)
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.connected = false
    this.closePromise = this.client.close().catch(() => {})
    return this.closePromise
  }
}

/** MCP SDK-backed stdio client; configured tools retain the harness permission boundary. */
export class McpStdioClient extends McpClient {
  constructor(
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    connectTimeoutMs = 10_000,
    onClose?: () => void,
  ) {
    const safeEnv = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    )
    const transport = new StdioClientTransport({
      command,
      args,
      cwd,
      env: safeEnv,
      stderr: "ignore",
      maxBufferSize: 1_000_000,
    })
    super(transport, connectTimeoutMs, onClose)
  }
}

/** MCP SDK-backed Streamable HTTP client using the system CA dispatcher. */
export class McpHttpClient extends McpClient {
  constructor(
    url: string,
    headers: Record<string, string> | undefined,
    connectTimeoutMs = 10_000,
    onClose?: () => void,
  ) {
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      ...(headers && Object.keys(headers).length > 0 ? { requestInit: { headers } } : {}),
      fetch: systemCaFetch,
    })
    super(transport, connectTimeoutMs, onClose)
  }
}
