import { useState } from "react"
import type { QueuedPromptItem, TurnState } from "../../../stores"
import type { SessionHistoryTurn } from "../../../../../contracts/session-history"
import { ConversationStream } from "../../../pages/WorkspacePage/components/ConversationStream/ConversationStream"
import { MessageQueueList } from "../../../pages/WorkspacePage/components/PromptBar/components/MessageQueueList"
import { PermissionDock } from "../../../pages/WorkspacePage/components/PromptBar/components/PermissionDock"
import { QuestionDock } from "../../../pages/WorkspacePage/components/PromptBar/components/QuestionDock"
import styles from "./DebugLogViewer.module.scss"

const MOCK_HISTORY_TURNS: SessionHistoryTurn[] = [
  {
    sessionId: "session-ui-preview",
    requestId: "qc-mock-history-1",
    userSeq: 1,
    assistantSeq: 2,
    state: "completed",
    workspacePath: "C:\\Users\\demo\\auth-service",
    prompt:
      "Implement a complete user authentication flow with email/password login, registration, password reset, and email verification. Use JWT tokens for session management and bcrypt for password hashing.",
    assistantText: [
      "### Authentication Plan",
      "",
      "Cấu hình hiện nằm trong **`src/config.ts`** và tài liệu chi tiết tại [file docs](abcd.docx):",
      "",
      "- `JWT_SECRET`: khóa ký token bắt buộc trong môi trường production.",
      "- `ACCESS_TOKEN_TTL`: thời gian sống token, mặc định `15m`.",
      "- `BCRYPT_ROUNDS`: độ phức tạp hash mật khẩu, mặc định `12`.",
      "",
      "Ví dụ chạy thử nhanh:",
      "",
      "```sh",
      "NODE_ENV=development JWT_SECRET=dev-secret PORT=8080 npm start",
      "```",
      "",
      "| Biến | Dev | Production |",
      "|---|---|---|",
      "| `NODE_ENV` | `development` | `production` |",
      "| `JWT_SECRET` | Secret cục bộ | Secret quản lý qua Vault |",
      "| `PORT` | `3000` | `8080` |",
      "",
      "> Lưu ý: Luôn ưu tiên lưu refresh token ở `HttpOnly` cookie để tránh XSS.",
    ].join("\n"),
    toolCalls: [
      { callId: "qc-tool-1", name: "glob", status: "done", detail: "src/auth/**/*.ts" },
      { callId: "qc-tool-2", name: "read", status: "done", detail: "src/config.ts:1-80" },
      { callId: "qc-tool-3", name: "grep", status: "done", detail: "\"JWT_SECRET\" in src/" },
      { callId: "qc-tool-4", name: "edit", status: "done", detail: "src/auth/service.ts" },
      { callId: "qc-tool-5", name: "shell", status: "error", detail: "npm test" },
    ],
    media: [
      {
        kind: "file",
        name: "Authentication Spec (abcd.docx)",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: 24576,
        path: "C:\\temp\\abcd.docx",
      },
    ],
    errorMessage: null,
    updatedAt: 1733700000000,
  },
]

function createInitialLiveTurn(): TurnState {
  return {
    requestId: "qc-mock-request-1",
    sessionId: "session-ui-preview",
    prompt: "Phân tích @[src/auth/service.ts] và chạy kiểm tra session storage.",
    assistantText:
      "Đang kiểm tra cấu hình `src/auth/service.ts` và đối chiếu với các test hiện có trước khi chạy suite integration.",
    isStreaming: true,
    error: null,
    warnings: ["Context usage is at 78% of the model window."],
    toolCalls: [
      {
        callId: "qc-live-1",
        name: "glob",
        status: "done",
        detail: "src/auth/**/*.ts",
        output: "src/auth/service.ts · src/auth/middleware.ts · src/auth/session.ts",
      },
      {
        callId: "qc-live-2",
        name: "read",
        status: "done",
        detail: "src/auth/service.ts:1-120",
        output: "Lines 1-120 of 120 (end of file) · export class AuthService",
      },
      {
        callId: "qc-live-3",
        name: "grep",
        status: "error",
        detail: "\"SESSION_TTL\" in src/missing",
        output: "ENOENT: no such file or directory, realpath 'src/missing'",
      },
      {
        callId: "qc-live-4",
        name: "shell",
        status: "pending",
        detail: "npm run test:integration -- --filter=auth",
      },
    ],
    permission: {
      id: "qc-mock-perm-1",
      tool: "shell",
      action: "run command",
      resource: "npm run test:integration -- --filter=auth",
      reason: "Run authentication integration test suite to verify token refresh behavior.",
    },
    question: {
      id: "qc-mock-question-1",
      prompt:
        "Session storage strategy\nI need to know your preference for storing JWT tokens on the client side. This affects security vs. convenience tradeoffs.",
      choices: [
        "HttpOnly Cookies (Recommended)\nMost secure. Tokens stored in httpOnly cookies, immune to XSS attacks. Works well for web apps but requires CORS setup.",
        "LocalStorage\nEasier implementation, accessible from JavaScript. Vulnerable to XSS attacks but suitable for internal tools with trusted code.",
        "Memory Only (SPA)\nTokens stored in memory, lost on refresh. Highest security but requires refresh token flow and persistence strategy.",
      ],
    },
    todos: [
      { id: "qc-todo-1", content: "Create user model with password hashing", status: "completed" },
      { id: "qc-todo-2", content: "Implement JWT token generation and validation", status: "in_progress" },
      { id: "qc-todo-3", content: "Add rate limiting headers to login endpoint", status: "pending" },
    ],
    toolStatus: "Read 5 files, waiting for permission…",
  }
}

const INITIAL_QUEUE: QueuedPromptItem[] = [
  { requestId: "qc-q-1", prompt: "Verify token expiration handling in middleware and write unit test" },
  { requestId: "qc-q-2", prompt: "Add rate limiting headers to the login endpoint response" },
  { requestId: "qc-q-3", prompt: "Audit refresh token rotation on concurrent API calls" },
  { requestId: "qc-q-4", prompt: "Document auth error codes in API reference" },
]

/** Self-contained Session UI showcase inside DebugLogViewer; does not touch real stores. */
export function SessionUiPreview() {
  const [liveTurn, setLiveTurn] = useState<TurnState>(() => createInitialLiveTurn())
  const [queue, setQueue] = useState<QueuedPromptItem[]>(INITIAL_QUEUE)

  const handleReset = () => {
    setLiveTurn(createInitialLiveTurn())
    setQueue(INITIAL_QUEUE)
  }

  return (
    <div className={styles.sessionUiShell}>
      <div className={styles.sessionUiToolbar}>
        <span className={styles.sessionUiHint}>
          Mock Session UI (Markdown, Tools, Todos, Warnings, Permission, Question, Queue) — isolated from real stores
        </span>
        <button type="button" className={styles.actionBtn} onClick={handleReset}>
          Reset Demo
        </button>
      </div>

      <div className={styles.sessionUiSection}>
        <div className={styles.sessionUiSectionHeader}>
          <span className={styles.sessionUiComponentBadge}>ConversationStream</span>
          <span className={styles.sessionUiSectionDesc}>
            Markdown, Code Block, Table, File Link, Tool Calls, Warnings &amp; Todos
          </span>
        </div>
        <div className={styles.sessionUiStreamWrap}>
          <ConversationStream
            historyTurns={MOCK_HISTORY_TURNS}
            retiredTurns={{}}
            pendingHistoryTurns={[]}
            liveTurn={liveTurn}
            onPermissionDecision={(_id, decision) =>
              setLiveTurn((prev) => ({
                ...prev,
                permission: null,
                assistantText: `${prev.assistantText}\n\n✓ Permission decision: ${decision}`,
              }))
            }
            onQuestionAnswer={(_id, answer) =>
              setLiveTurn((prev) => ({
                ...prev,
                question: null,
                assistantText: `${prev.assistantText}\n\n✓ Selected answer: ${answer}`,
              }))
            }
          />
        </div>
      </div>

      {liveTurn.permission && (
        <div className={styles.sessionUiSection}>
          <div className={styles.sessionUiSectionHeader}>
            <span className={styles.sessionUiComponentBadge}>PermissionDock</span>
            <span className={styles.sessionUiSectionDesc}>Tool permission prompt (Deny / Allow once)</span>
          </div>
          <PermissionDock
            permission={liveTurn.permission}
            onDeny={() =>
              setLiveTurn((prev) => ({
                ...prev,
                permission: null,
                assistantText: `${prev.assistantText}\n\n✓ Permission decision: deny`,
              }))
            }
            onAllow={() =>
              setLiveTurn((prev) => ({
                ...prev,
                permission: null,
                assistantText: `${prev.assistantText}\n\n✓ Permission decision: allow`,
              }))
            }
          />
        </div>
      )}

      {liveTurn.question && (
        <div className={styles.sessionUiSection}>
          <div className={styles.sessionUiSectionHeader}>
            <span className={styles.sessionUiComponentBadge}>QuestionDock</span>
            <span className={styles.sessionUiSectionDesc}>Interactive question choices &amp; free-text input</span>
          </div>
          <div className={styles.sessionUiDockCard}>
            <QuestionDock
              questions={[liveTurn.question]}
              onAnswer={(_id, answer) =>
                setLiveTurn((prev) => ({
                  ...prev,
                  question: null,
                  assistantText: `${prev.assistantText}\n\n✓ Selected answer: ${answer}`,
                }))
              }
            />
          </div>
        </div>
      )}

      {queue.length > 0 && (
        <div className={styles.sessionUiSection}>
          <div className={styles.sessionUiSectionHeader}>
            <span className={styles.sessionUiComponentBadge}>MessageQueueList</span>
            <span className={styles.sessionUiSectionDesc}>Queued prompts with Send now, Edit &amp; Delete</span>
          </div>
          <div className={styles.sessionUiQueueCard}>
            <MessageQueueList
              items={queue}
              canManageItem={() => true}
              onSendNow={(requestId) => {
                const target = queue.find((item) => item.requestId === requestId)
                if (!target) return
                setQueue((prev) => prev.filter((item) => item.requestId !== requestId))
                setLiveTurn((prev) => ({
                  ...prev,
                  prompt: target.prompt,
                  assistantText: `[Preview] Sent queued message: "${target.prompt}"`,
                  permission: null,
                  question: null,
                }))
              }}
              onEdit={() => {}}
              onDelete={(requestId) =>
                setQueue((prev) => prev.filter((item) => item.requestId !== requestId))
              }
            />
          </div>
        </div>
      )}
    </div>
  )
}
