import { expect, it } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { HarnessEvent } from "../../../src/contracts/events"
import { ToolRegistry } from "../../../src/harness/agent/tool-registry"
import { LocalExecutionEnvironment } from "../../../src/harness/execution/local-execution-environment"
import { McpToolHost } from "../../../src/harness/mcp/mcp-tool-host"
import { PermissionManager } from "../../../src/harness/permissions/permission-manager"
import { HarnessRuntime } from "../../../src/harness/runtime"
import { InMemoryTurnStore } from "../../../src/harness/session/in-memory-turn-store"
import { createToolTestContext } from "../tools/tool-test-context"

const fixture = resolve(import.meta.dir, "../../fixtures/mcp-stdio-server.mjs")

it("exposes validated MCP tools as namespaced tools requiring permission", async () => {
  const testContext = await createToolTestContext()
  const host = new McpToolHost(JSON.stringify([{ name: "local", command: process.execPath, args: [fixture] }]))
  try {
    const { tools, warnings } = await host.tools(testContext.context.workspacePath)
    expect(warnings).toEqual([])
    expect(tools.map((tool) => tool.definition.name)).toEqual(["mcp_local_echo"])
    const prepared = await tools[0]!.prepare!({ text: "hello" }, testContext.context)
    expect(prepared.permissionRequests[0]).toMatchObject({ tool: "mcp", reason: "This invokes a configured external MCP server." })
    expect(await tools[0]!.execute({ text: "hello" }, testContext.context, prepared.data)).toBe("echo:hello")
    await expect(tools[0]!.execute(["not", "an object"], testContext.context)).rejects.toThrow("arguments must be an object")
  } finally {
    await host.close()
    await testContext.cleanup()
  }
})

it("warns instead of throwing on invalid MCP_SERVERS, env collisions, and bad or duplicate tool schemas", async () => {
  const invalidJson = new McpToolHost("not json")
  expect(await invalidJson.tools(process.cwd())).toEqual({
    tools: [],
    warnings: ["MCP_SERVERS must be a valid JSON array"],
  })
  await invalidJson.close()

  const invalidCwd = new McpToolHost(JSON.stringify([{ name: "local", command: process.execPath, cwd: 5 }]))
  const invalidResult = await invalidCwd.tools(process.cwd())
  expect(invalidResult.tools).toEqual([])
  expect(invalidResult.warnings[0]).toContain("Invalid MCP_SERVERS")
  await invalidCwd.close()

  const host = new McpToolHost(JSON.stringify([{ name: "local", command: process.execPath, args: [fixture, "bad-schema"] }]))
  host.configure([{ transport: "stdio", name: "local", command: process.execPath, args: [fixture] }])
  try {
    const { tools, warnings } = await host.tools(process.cwd())
    expect(tools.map((tool) => tool.definition.name)).toEqual(["mcp_local_good"])
    expect(warnings.some((w) => w.includes("MCP_SERVERS already defines it"))).toBe(true)
    expect(warnings.some((w) => w.includes("huge"))).toBe(true)
    expect(warnings.some((w) => w.includes("already taken"))).toBe(true)
  } finally {
    await host.close()
  }
})

it("reconfigure changes the tool list and removed servers fail on call", async () => {
  const testContext = await createToolTestContext()
  const host = new McpToolHost(undefined)
  host.configure([{ transport: "stdio", name: "srv", command: process.execPath, args: [fixture] }])
  try {
    const first = await host.tools(testContext.context.workspacePath)
    expect(first.tools.map((t) => t.definition.name)).toEqual(["mcp_srv_echo"])

    host.configure([{ transport: "stdio", name: "srv", command: process.execPath, args: [fixture, "alt-tool"] }])
    const second = await host.tools(testContext.context.workspacePath)
    expect(second.tools.map((t) => t.definition.name)).toEqual(["mcp_srv_ping"])
    expect(await second.tools[0]!.execute({}, testContext.context)).toBe("echo:ping")
    await expect(first.tools[0]!.execute({}, testContext.context)).rejects.toThrow("MCP server srv changed during this turn")

    host.configure([])
    await expect(second.tools[0]!.execute({}, testContext.context)).rejects.toThrow("MCP server srv was removed or disabled")
  } finally {
    await host.close()
    await testContext.cleanup()
  }
})

it("keeps healthy servers when one fails, warns without leaking secrets, and retries on the next tools() call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ccodex-mcp-retry-"))
  const flagFile = join(dir, "ready")
  const secret = "super-secret-api-key-9876"
  const host = new McpToolHost(undefined, { connectTimeoutMs: 2_000 })
  host.configure([
    { transport: "stdio", name: "good", command: process.execPath, args: [fixture] },
    { transport: "stdio", name: "flaky", command: process.execPath, args: [fixture, "fail-until-file", flagFile] },
    {
      transport: "stdio",
      name: "leaky",
      command: process.execPath,
      args: [fixture, "secret-fail-init"],
      env: { API_SECRET: secret },
    },
  ])
  try {
    const first = await host.tools(dir)
    expect(first.tools.map((t) => t.definition.name)).toEqual(["mcp_good_echo"])
    expect(first.warnings.some((w) => w.startsWith("MCP server flaky is unavailable:"))).toBe(true)
    const leakyWarning = first.warnings.find((w) => w.startsWith("MCP server leaky is unavailable:"))
    expect(leakyWarning).toBeDefined()
    expect(leakyWarning).not.toContain(secret)
    expect(leakyWarning).toContain("***")

    writeFileSync(flagFile, "ok")
    const second = await host.tools(dir)
    expect(second.tools.map((t) => t.definition.name)).toEqual(["mcp_good_echo", "mcp_flaky_echo"])
  } finally {
    await host.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it("lets an in-flight tool call finish across configure() before retiring the old connection", async () => {
  const testContext = await createToolTestContext()
  const host = new McpToolHost(undefined)
  host.configure([{ transport: "stdio", name: "slow", command: process.execPath, args: [fixture] }])
  try {
    const { tools } = await host.tools(testContext.context.workspacePath)
    const inFlight = tools[0]!.execute({ text: "still-running", delayMs: 200 }, testContext.context)
    // Reconfigure while the call is still executing
    host.configure([])
    expect(await inFlight).toBe("echo:still-running")
    // Subsequent call after removal must fail
    await expect(tools[0]!.execute({ text: "after" }, testContext.context)).rejects.toThrow("MCP server slow was removed or disabled")
  } finally {
    await host.close()
    await testContext.cleanup()
  }
})

it("retires the connection after a transport error (not isError) and redacts secrets in results and errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ccodex-mcp-retire-"))
  const counterFile = join(dir, "inits")
  const testContext = await createToolTestContext()
  const secret = "Bearer tok_very_secret_value_42"
  const bareToken = "tok_very_secret_value_42"
  const host = new McpToolHost(undefined)
  host.configure([{
    transport: "stdio",
    name: "srv",
    command: process.execPath,
    args: [fixture, "count-inits", counterFile],
    env: { API_SECRET: secret },
  }])
  try {
    const { tools } = await host.tools(testContext.context.workspacePath)
    expect(readFileSync(counterFile, "utf8")).toBe("1")

    // Secret redacted in normal result
    const out = await tools[0]!.execute({ echoSecret: true }, testContext.context)
    expect(out).not.toContain(bareToken)
    expect(out).toContain("***")

    // A secret that straddles the result limit is redacted before the cut
    const long = await tools[0]!.execute({ text: "x".repeat(29_980) + secret }, testContext.context) as string
    expect(long.length).toBeLessThanOrEqual(30_000)
    expect(long).not.toContain(bareToken.slice(0, 12))

    // isError result redacts secret and does NOT retire the connection
    await expect(tools[0]!.execute({ fail: true, echoSecret: true }, testContext.context)).rejects.toThrow("***")
    await host.tools(testContext.context.workspacePath)
    expect(readFileSync(counterFile, "utf8")).toBe("1")

    // Transport crash retires the connection so the next tools() reconnects
    await expect(tools[0]!.execute({ crash: true }, testContext.context)).rejects.toThrow()
    await host.tools(testContext.context.workspacePath)
    expect(readFileSync(counterFile, "utf8")).toBe("2")
  } finally {
    await host.close()
    await testContext.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
})

it("supports Streamable HTTP transport, sends configured headers, and redacts Bearer tokens", async () => {
  const testContext = await createToolTestContext()
  const token = "http_secret_token_xyz99"
  const seenHeaders: Array<string | null> = []
  let rejectAuth = false

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const auth = req.headers.get("authorization")
      seenHeaders.push(auth)
      if (rejectAuth || auth !== `Bearer ${token}`) {
        return new Response(`Unauthorized token ${token}`, { status: 401 })
      }
      if (req.method === "GET") {
        return new Response(null, { status: 405 })
      }
      if (req.method === "DELETE") {
        return new Response(null, { status: 204 })
      }
      const body = (await req.json()) as { id?: number | string; method: string; params?: { name?: string; arguments?: Record<string, unknown> } }
      if (body.id === undefined) {
        return new Response(null, { status: 202 })
      }
      let result: unknown = {}
      if (body.method === "initialize") {
        result = {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {} },
          serverInfo: { name: "http-fixture", version: "1.0.0" },
        }
      } else if (body.method === "tools/list") {
        result = {
          tools: [{
            name: "greet",
            description: "Greet over HTTP",
            inputSchema: { type: "object", properties: { name: { type: "string" } } },
          }],
        }
      } else if (body.method === "tools/call") {
        const who = String(body.params?.arguments?.name ?? "world")
        result = { content: [{ type: "text", text: `hi ${who} (${token})` }] }
      }
      return Response.json({ jsonrpc: "2.0", id: body.id, result })
    },
  })

  const host = new McpToolHost(undefined, { connectTimeoutMs: 2_000 })
  try {
    host.configure([{
      transport: "http",
      name: "remote",
      url: `http://127.0.0.1:${server.port}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    }])

    const { tools, warnings } = await host.tools(testContext.context.workspacePath)
    expect(warnings).toEqual([])
    expect(tools.map((t) => t.definition.name)).toEqual(["mcp_remote_greet"])
    expect(seenHeaders.every((h) => h === `Bearer ${token}`)).toBe(true)

    const output = await tools[0]!.execute({ name: "alice" }, testContext.context)
    expect(output).toBe("hi alice (***)")
    expect(output).not.toContain(token)

    // Verify connect failure warning also redacts bare Bearer token
    rejectAuth = true
    host.configure([{
      transport: "http",
      name: "remote2",
      url: `http://127.0.0.1:${server.port}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    }])
    const failed = await host.tools(testContext.context.workspacePath)
    expect(failed.tools).toEqual([])
    expect(failed.warnings.length).toBe(1)
    expect(failed.warnings[0]).toStartWith("MCP server remote2 is unavailable:")
    expect(failed.warnings[0]).not.toContain(token)
  } finally {
    await host.close()
    await server.stop(true)
    await testContext.cleanup()
  }
})

it("extends ToolRegistry per turn and emits MCP_WARNING events in HarnessRuntime", async () => {
  const baseTools = new ToolRegistry()
  const events: HarnessEvent[] = []
  let advertisedToolNames: string[] = []
  let done!: () => void
  const completed = new Promise<void>((resolveDone) => { done = resolveDone })

  const runtime = new HarnessRuntime({
    turns: new InMemoryTurnStore(1002),
    tools: baseTools,
    permissions: new PermissionManager((e) => events.push(e)),
    createChatModel: () => ({
      async *stream(request) {
        advertisedToolNames = (request.tools ?? []).map((t) => t.name)
        yield {
          type: "response.completed",
          finish_reason: "stop",
          output: [{ type: "message", role: "assistant", content: "ok" }],
        }
      },
    }),
    createExecutionEnvironment: (path) => new LocalExecutionEnvironment(path),
    async loadMcpTools() {
      return {
        tools: [{
          definition: {
            type: "function",
            name: "mcp_demo_ping",
            description: "Ping",
            parameters: { type: "object", properties: {} },
            strict: false,
          },
          execute: async () => "pong",
        }],
        warnings: ["MCP server dead is unavailable: boom"],
      }
    },
    emit(event) {
      events.push(event)
      if (event.type === "chat.completed") done()
    },
  })

  runtime.submit({
    type: "chat.submit",
    modelId: 1,
    requestId: "req-mcp-1",
    sessionId: "sess-mcp-1",
    prompt: "hello",
    model: "test",
    approvalMode: "manual",
  })
  await completed

  expect(advertisedToolNames).toEqual(["mcp_demo_ping"])
  expect(baseTools.definitions()).toEqual([])
  expect(events.some((e) =>
    e.type === "mcp.warning"
    && e.requestId === "req-mcp-1"
    && e.sessionId === "sess-mcp-1"
    && e.message === "MCP server dead is unavailable: boom",
  )).toBe(true)
})
