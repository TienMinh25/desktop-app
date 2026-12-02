import { Fragment, useEffect, useRef, useState } from "react"
import type { SessionHistoryTurn } from "../../../../../../contracts/session-history"
import type { RetiredTurnExtras, TurnState } from "../../../../stores"
import { ImageLightbox, type LightboxImage } from "../../../../components/ui/ImageLightbox/ImageLightbox"
import { MarkdownRenderer } from "../../../../components/ui/MarkdownRenderer/MarkdownRenderer"
import styles from "./ConversationStream.module.scss"

interface ConversationStreamProps {
  historyTurns: SessionHistoryTurn[]
  retiredTurns?: Readonly<Record<string, RetiredTurnExtras>>
  pendingHistoryTurns?: readonly TurnState[]
  liveTurn?: TurnState
  onPermissionDecision: (id: string, decision: "allow" | "deny") => void
  onQuestionAnswer: (id: string, answer: string) => void
}

interface MediaPathRowProps {
  path: string
  name: string
  problem: string | null
  setProblem: (problem: string | null) => void
}

export function MediaPathRow({ path, name, problem, setProblem }: MediaPathRowProps) {
  async function open() {
    try {
      const result = await window.desktop.openMediaPath(path)
      setProblem(result.ok ? null : result.error === "missing" ? "File was moved or deleted." : "This file cannot be opened.")
    } catch {
      // The preload reports IPC failures to the global error toast.
    }
  }

  return (
    <div className={styles.mediaPathRow}>
      <button type="button" className={styles.mediaPathButton} onClick={open}>
        <strong>{name}</strong>
        <span className={styles.mediaPathValue}>{path}</span>
      </button>
      {problem && <span className={styles.mediaMissingText} role="status">{problem}</span>}
    </div>
  )
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

function Warnings({ warnings }: { warnings: readonly string[] }) {
  return warnings.map((warning, index) => (
    <div key={`${index}-${warning}`} className={styles.warningLine} role="status">
      {warning}
    </div>
  ))
}

function Todos({ todos }: { todos: TurnState["todos"] }) {
  if (todos.length === 0) return null
  return (
    <section className={styles.todoCard}>
      <strong>Tasks</strong>
      {todos.map((todo) => (
        <div key={todo.id} className={todo.status === "pending" ? styles.todoPending : undefined}>
          {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "◉" : "○"} {todo.content}
        </div>
      ))}
    </section>
  )
}

function UserPrompt({
  prompt,
  images,
  onOpenImage,
}: {
  prompt: string
  images?: readonly { src: string; name: string }[]
  onOpenImage: (image: LightboxImage) => void
}) {
  const [copied, setCopied] = useState(false)

  const copyPrompt = () => {
    void navigator.clipboard?.writeText(prompt).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }

  return (
    <div className={styles.msgUserRow}>
      <button
        type="button"
        className={`${styles.copyPromptBtn} ${copied ? styles.copied : ""}`}
        title={copied ? "Copied" : "Copy prompt"}
        aria-label={copied ? "Copied" : "Copy prompt"}
        onClick={copyPrompt}
      >
        {copied ? (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-6.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
            <path
              d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5.5A1.5 1.5 0 0 0 4 11h1.5"
              stroke="currentColor"
              strokeWidth="1.3"
            />
          </svg>
        )}
      </button>
      <div className={styles.msgUserContent}>
        {images && images.length > 0 && (
          <div className={styles.userImagesList}>
            {images.map((img, index) => (
              <button
                key={`${img.name}-${index}`}
                type="button"
                className={styles.userAttachedImageButton}
                aria-label={`Open ${img.name} image preview`}
                onClick={() => onOpenImage(img)}
              >
                <img
                  className={styles.userAttachedImage}
                  src={img.src}
                  alt={img.name}
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        )}
        <div className={styles.msgUserBubble}>{prompt}</div>
      </div>
    </div>
  )
}

function TurnStatus({ message }: { message: string | null }) {
  if (!message) return null
  return <div className={styles.agentStatusLine} role={message === "Cancelled" ? "status" : undefined}>{message}</div>
}

function ToolCallsCard({ toolCalls }: { toolCalls: SessionHistoryTurn["toolCalls"] }) {
  const [isExpanded, setIsExpanded] = useState(false)
  if (toolCalls.length === 0) return null

  return (
    <section className={styles.toolCard} aria-label="Tool calls">
      <button
        type="button"
        className={styles.toolCardToggle}
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((prev) => !prev)}
      >
        <span className={styles.toolCardTitle}>
          <span className={`${styles.toolCardChevron} ${isExpanded ? styles.toolCardChevronOpen : ""}`} aria-hidden="true">
            ▸
          </span>
          <strong>Tools</strong>
          <span className={styles.toolCardCount}>{toolCalls.length}</span>
        </span>
        <span className={styles.toolCardHint}>{isExpanded ? "Collapse" : "Expand"}</span>
      </button>
      <div className={`${styles.toolCardList} ${!isExpanded ? styles.toolCardListCollapsed : ""}`} hidden={!isExpanded}>
        {toolCalls.map((call) => (
          <div
            key={call.callId}
            className={`${styles.toolCardItem} ${call.status === "pending" ? styles.todoPending : ""}`}
          >
            <span aria-hidden="true">{call.status === "done" ? "✓" : call.status === "error" ? "✕" : "○"}</span>{" "}
            {call.name}
            <span className={styles.srOnly}>{call.status === "done" ? ", done" : call.status === "error" ? ", failed" : ", not finished"}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function RuntimeTurn({ liveTurn, onOpenImage }: {
  liveTurn: TurnState
  onOpenImage: (image: LightboxImage) => void
}) {
  return (
    <>
      <UserPrompt
        prompt={liveTurn.prompt}
        images={liveTurn.images?.map((img) => ({ src: img.dataUrl, name: img.name }))}
        onOpenImage={onOpenImage}
      />
      <div className={styles.msgAiRow}>
        {liveTurn.assistantText ? (
          <MarkdownRenderer content={liveTurn.assistantText} />
        ) : liveTurn.isStreaming ? (
          <div className={styles.thinkingShimmer}>Thinking…</div>
        ) : null}
        <Warnings warnings={liveTurn.warnings} />
        <Todos todos={liveTurn.todos} />
        <TurnStatus message={liveTurn.error} />
      </div>
    </>
  )
}

export function ConversationStream({
  historyTurns,
  retiredTurns = {},
  pendingHistoryTurns = [],
  liveTurn,
}: ConversationStreamProps) {
  const [pathProblems, setPathProblems] = useState<Record<string, string | null>>({})
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)
  const scrollAreaRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const prevTurnCountRef = useRef(0)
  const prevLiveRequestIdRef = useRef<string | null>(null)
  const prevPermissionIdRef = useRef<string | null>(null)
  const prevQuestionIdRef = useRef<string | null>(null)

  useEffect(() => {
    const el = scrollAreaRef.current
    if (!el) return

    const currentPermissionId = liveTurn?.permission?.id ?? null
    const currentQuestionId = liveTurn?.question?.id ?? null
    const isInitialOrSessionSwitch = prevTurnCountRef.current === 0 && prevLiveRequestIdRef.current === null
    const isNewPromptSubmitted = Boolean(liveTurn?.requestId && liveTurn.requestId !== prevLiveRequestIdRef.current)
    const justAnsweredPrompt =
      (prevPermissionIdRef.current !== null && currentPermissionId === null) ||
      (prevQuestionIdRef.current !== null && currentQuestionId === null)
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140

    if (isInitialOrSessionSwitch || isNewPromptSubmitted || justAnsweredPrompt || isNearBottom) {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
      }
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null
        if (scrollAreaRef.current) {
          scrollAreaRef.current.scrollTop = scrollAreaRef.current.scrollHeight
        }
      })
    }

    prevTurnCountRef.current = historyTurns.length
    prevLiveRequestIdRef.current = liveTurn?.requestId ?? null
    prevPermissionIdRef.current = currentPermissionId
    prevQuestionIdRef.current = currentQuestionId

    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
    }
  }, [
    historyTurns.length,
    pendingHistoryTurns.length,
    liveTurn?.requestId,
    liveTurn?.assistantText,
    liveTurn?.permission,
    liveTurn?.question,
  ])

  return (
    <>
      <div ref={scrollAreaRef} className={styles.chatScrollArea} tabIndex={-1}>
        {historyTurns.map((turn, index) => (
          <Fragment key={`${turn.userSeq}-${turn.assistantSeq}`}>
            {(turn.prompt || (turn.userMedia && turn.userMedia.length > 0)) && (
              <UserPrompt
                prompt={turn.prompt}
                images={(turn.userMedia ?? [])
                  .filter((m): m is typeof m & { sha256: string } => m.kind === "image" && Boolean(m.sha256))
                  .map((m) => ({ src: `ccodex-media://${m.sha256}`, name: m.name }))}
                onOpenImage={setLightboxImage}
              />
            )}
            {/* The folder belongs to the prompt, shown only when it changes from the turn before */}
            {turn.workspacePath && turn.workspacePath !== historyTurns[index - 1]?.workspacePath && (
              <div className={styles.turnWorkspacePath} title={turn.workspacePath}>
                Workspace: {folderName(turn.workspacePath)}
              </div>
            )}
            <div className={styles.msgAiRow}>
              {turn.assistantText && (
                <MarkdownRenderer content={turn.assistantText} />
              )}
              <ToolCallsCard toolCalls={turn.toolCalls} />
              {turn.media.length > 0 && (
                <div className={styles.mediaList}>
                  {turn.media.map(({ kind, sha256, name, path }, index) =>
                    kind === "image" && sha256 ? (
                      <button
                        key={`${sha256}-${index}`}
                        type="button"
                        className={styles.mediaImageButton}
                        aria-label={`Open ${name} image preview`}
                        onClick={() => setLightboxImage({ src: `ccodex-media://${sha256}`, name })}
                      >
                        <img
                          className={styles.mediaImage}
                          src={`ccodex-media://${sha256}`}
                          loading="lazy"
                          alt={name}
                        />
                      </button>
                    ) : path ? (
                      <MediaPathRow
                        key={`${path}-${index}`}
                        path={path}
                        name={name}
                        problem={pathProblems[path] ?? null}
                        setProblem={(problem) => setPathProblems(prev => ({ ...prev, [path]: problem }))}
                      />
                    ) : null,
                  )}
                </div>
              )}
              {turn.requestId && retiredTurns[turn.requestId] && (
                <>
                  <Warnings warnings={retiredTurns[turn.requestId]!.warnings} />
                  <Todos todos={retiredTurns[turn.requestId]!.todos} />
                </>
              )}
              {turn.state === "interrupted" && (
                <div className={styles.agentStatusLine}>This turn was interrupted.</div>
              )}
              <TurnStatus message={turn.errorMessage || (turn.state === "failed" ? "This turn failed." : null)} />
            </div>
          </Fragment>
        ))}
        {(liveTurn ? [...pendingHistoryTurns, liveTurn] : pendingHistoryTurns).map(turn => (
          <RuntimeTurn
            key={turn.requestId}
            liveTurn={turn}
            onOpenImage={setLightboxImage}
          />
        ))}
      </div>
      <ImageLightbox
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        fallbackFocusRef={scrollAreaRef}
      />
    </>
  )
}
