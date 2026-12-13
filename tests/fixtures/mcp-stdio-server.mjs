import { createInterface } from "node:readline"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const mode = process.argv[2] ?? "normal"
const arg = process.argv[3]
const input = createInterface({ input: process.stdin })

input.on("line", (line) => {
  const message = JSON.parse(line)
  if (mode === "bad-json") {
    process.stdout.write("not json\n")
    return
  }
  if (mode === "bad-response-shape") {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: "wrong", result: {} })}\n`)
    return
  }
  if (!Number.isInteger(message.id)) return

  const respond = (payload) => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload })}\n`)
  }

  if (mode === "secret-fail-init" && message.method === "initialize") {
    respond({ error: { code: -32000, message: `auth failed for ${process.env.API_SECRET ?? ""}` } })
    return
  }

  if (mode === "fail-until-file" && message.method === "initialize") {
    if (!arg || !existsSync(arg)) {
      respond({ error: { code: -32000, message: "not ready yet" } })
      return
    }
  }

  if (mode === "count-inits" && message.method === "initialize" && arg) {
    const count = existsSync(arg) ? Number(readFileSync(arg, "utf8")) || 0 : 0
    writeFileSync(arg, String(count + 1))
  }

  if (message.method === "initialize") {
    const result = mode === "bad-initialize" ? "malformed" : {
      protocolVersion: mode === "bad-version" ? "unknown" : "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1.0.0" },
    }
    respond({ result })
    return
  }

  if (message.method === "tools/list") {
    let result
    if (mode === "bad-tools") {
      result = { tools: "not-an-array" }
    } else if (mode === "alt-tool") {
      result = { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object", properties: {} } }] }
    } else if (mode === "bad-schema") {
      result = {
        tools: [
          { name: "good", description: "Good tool", inputSchema: { type: "object", properties: {} } },
          { name: "huge", description: "Too big", inputSchema: { type: "object", description: "x".repeat(51_000) } },
          { name: "good", description: "Duplicate name", inputSchema: { type: "object", properties: {} } },
        ],
      }
    } else {
      result = {
        tools: [{
          name: "echo",
          description: "Echo text",
          inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        }],
      }
    }
    respond({ result })
    return
  }

  if (message.method === "tools/call") {
    const callArgs = message.params.arguments ?? {}
    if (callArgs.crash) {
      process.exit(1)
    }
    const finish = () => {
      if (callArgs.fail) {
        const msg = callArgs.echoSecret ? `rejected ${process.env.API_SECRET ?? ""}` : "server rejected call"
        respond({ result: { isError: true, content: [{ type: "text", text: msg }] } })
        return
      }
      const text = callArgs.echoSecret
        ? `secret:${process.env.API_SECRET ?? ""}`
        : `echo:${callArgs.text ?? message.params.name}`
      respond({ result: { content: [{ type: "text", text }] } })
    }
    const delayMs = Number(callArgs.delayMs ?? 0)
    if (delayMs > 0) setTimeout(finish, delayMs)
    else finish()
    return
  }

  respond({ result: {} })
})
