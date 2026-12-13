import Database from "better-sqlite3"
import { type HarnessCommand } from "../contracts/commands"
import type { HarnessEvent } from "../contracts/events"
import { HARNESS_COMMAND_TYPES, HARNESS_EVENT_TYPES } from "../contracts/message-types"
import { isHarnessCommand } from "../contracts/guards"
import { ChatClient } from "../domain/chat/chat-client"
import { validate } from "../infrastructure/config/environment"
import { configureConnection, type Db } from "../infrastructure/db/sqlite"
import { accountDbPath } from "../infrastructure/account-directory"
import { BackendHttpClient } from "../infrastructure/http/backend-http-client"
import { AuthTokenProvider } from "./auth-token-provider"
import { HarnessRuntime } from "../harness/runtime"
import { PermissionManager } from "../harness/permissions/permission-manager"
import { QuestionManager } from "../harness/interaction/question-manager"
import { ToolRegistry } from "../harness/agent/tool-registry"
import { SqliteTurnStore } from "../harness/session/sqlite-turn-store"
import { LocalExecutionEnvironment } from "../harness/execution/local-execution-environment"
import { LspManager } from "../harness/lsp/lsp-manager"
import { McpToolHost } from "../harness/mcp/mcp-tool-host"
import { applyPatchTool } from "../harness/tools/apply-patch-tool"
import { shellTool } from "../harness/tools/shell-tool"
import { editTool } from "../harness/tools/edit-tool"
import { globTool } from "../harness/tools/glob-tool"
import { grepTool } from "../harness/tools/grep-tool"
import { createLspTool } from "../harness/tools/lsp-tool"
import { readTool } from "../harness/tools/read-tool"
import { createSkillTool } from "../harness/tools/skill-tool"
import { todoWriteTool } from "../harness/tools/todowrite-tool"
import { webfetchTool } from "../harness/tools/webfetch-tool"
import { writeTool } from "../harness/tools/write-tool"
import { questionTool } from "../harness/tools/question-tool"

const parentPort = process.parentPort
if (!parentPort) throw new Error("Harness process must be started by Electron utilityProcess.fork")
const envConfig = validate(process.env)
const authTokenProvider = new AuthTokenProvider(parentPort)

// Main forks the harness per signed-in account and passes that account's ~/.ccodex/<ldap> directory
const accountDir = process.argv.find((arg) => arg.startsWith("--account-dir="))?.slice("--account-dir=".length)
if (!accountDir) throw new Error("Harness process requires --account-dir=<path>")
let db: Db | null = new Database(accountDbPath(accountDir), { fileMustExist: true })
configureConnection(db, { synchronous: "FULL" })
const turns = new SqliteTurnStore(db)
turns.recoverInterrupted()

const tools = new ToolRegistry()
const lspManager = new LspManager()
for (const tool of [readTool, writeTool, editTool, globTool, grepTool, shellTool, applyPatchTool, createLspTool(lspManager), webfetchTool, todoWriteTool, createSkillTool(accountDir), questionTool]) tools.register(tool)
const permissions = new PermissionManager((event) => parentPort.postMessage(event))
const questions = new QuestionManager((event) => parentPort.postMessage(event))
const mcpHost = new McpToolHost(process.env.MCP_SERVERS)

const runtime = new HarnessRuntime({
  turns,
  tools,
  permissions,
  askUser(question) { return questions.ask(question) },
  cancelQuestionsForSession(sessionId) { questions.cancelSession(sessionId) },
  // Creates the authenticated backend stream adapter for the selected model.
  createChatModel(config) {
    return new ChatClient(config, new BackendHttpClient(envConfig.BACKEND_HOST, authTokenProvider))
  },
  createExecutionEnvironment(workspacePath) { return new LocalExecutionEnvironment(workspacePath) },
  loadMcpTools(workspacePath) { return mcpHost.tools(workspacePath) },
  emit(event: HarnessEvent) { parentPort.postMessage(event) },
})

parentPort.on("message", (messageEvent) => {
  if (!isHarnessCommand(messageEvent.data)) return
  const command = messageEvent.data as HarnessCommand
  switch (command.type) {
    case HARNESS_COMMAND_TYPES.PERMISSION_RESPOND:
      permissions.respond(command.permissionRequestId, command.decision)
      return
    case HARNESS_COMMAND_TYPES.QUESTION_RESPOND:
      questions.respond(command.questionRequestId, command.answer)
      return
    case HARNESS_COMMAND_TYPES.PING:
      parentPort.postMessage({ type: HARNESS_EVENT_TYPES.PONG, requestId: command.requestId } satisfies HarnessEvent)
      return
    case HARNESS_COMMAND_TYPES.CHAT_SUBMIT:
      runtime.submit(command)
      return
    case HARNESS_COMMAND_TYPES.CHAT_CANCEL:
      runtime.cancelSession(command)
      return
    case HARNESS_COMMAND_TYPES.SESSION_DELETE:
      runtime.deleteSession(command)
      return
    case HARNESS_COMMAND_TYPES.LSP_CONFIGURE:
      lspManager.setConfiguration(command.servers)
      return
    case HARNESS_COMMAND_TYPES.MCP_CONFIGURE:
      mcpHost.configure(command.servers)
      return
    default:
      return assertNever(command)
  }
})

parentPort.postMessage({ type: HARNESS_EVENT_TYPES.HARNESS_READY } satisfies HarnessEvent)

function assertNever(value: never): never {
  throw new Error(`Unhandled harness command: ${JSON.stringify(value)}`)
}

let closed = false
let closingMcp: Promise<void> | null = null
function cleanup() {
  if (closed) return
  closed = true
  try {
    questions.close()
    closingMcp = mcpHost.close()
    lspManager.close()
    authTokenProvider.close()
  } finally {
    db?.close()
    db = null
  }
}

async function shutdown() {
  cleanup()
  if (closingMcp) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      closingMcp.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 4_000)
      }),
    ])
    if (timer) clearTimeout(timer)
  }
  process.exit(0)
}

process.once("exit", cleanup)
process.once("SIGTERM", () => { void shutdown() })
process.once("SIGINT", () => { void shutdown() })
