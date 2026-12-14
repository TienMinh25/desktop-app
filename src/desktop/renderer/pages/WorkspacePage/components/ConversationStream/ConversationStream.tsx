import { useEffect, useRef, useState } from "react"
import type { SessionHistoryTurn } from "../../../../../../contracts/session-history"
import { STREAMING_DISPLAY_CONFIG } from "../../../../constants"
import { usePromptSettingsStore, type RetiredTurnExtras, type TurnState } from "../../../../stores"
import { CheckIcon, CopyIcon, FileIcon } from "../../../../assets/icons"
import { ImageLightbox, type LightboxImage } from "../../../../components/ui/ImageLightbox/ImageLightbox"
import { MarkdownRenderer } from "../../../../components/ui/MarkdownRenderer/MarkdownRenderer"
import { Tooltip } from "../../../../components/ui/Tooltip/Tooltip"
import { openLocalFileWithToast } from "../../../../utils/open-local-file"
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

function isAbsoluteLocalPath(value: string): boolean {
  return /^(?:[a-zA-Z]:[\\/]|\/|\\\\)/.test(value.trim())
}

function extractParentDir(filePath: string): string | null {
  const trimmed = filePath.trim()
  if (!isAbsoluteLocalPath(trimmed) || /["';|&<>]/.test(trimmed)) return null
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
  return idx > 0 ? trimmed.slice(0, idx) : null
}

const FILE_TOOL_NAMES = new Set(["read", "write", "edit", "patch", "view_file", "create_file"])

function extractTurnFallbackDirs(
  prompt: string,
  workspacePath?: string | null,
  toolCalls?: readonly { name?: string; detail?: string }[],
): string[] {
  const dirs: string[] = []
  const addDir = (dir: string | null | undefined) => {
    const trimmed = dir?.trim()
    if (trimmed && isAbsoluteLocalPath(trimmed) && !/["';|&<>]/.test(trimmed) && !dirs.includes(trimmed)) {
      dirs.push(trimmed)
    }
  }

  addDir(workspacePath)
  for (const match of prompt.matchAll(/@\[([^[\]]+)\]/g)) {
    const filePath = match[1]
    if (filePath) addDir(extractParentDir(filePath))
  }
  if (toolCalls) {
    for (const call of toolCalls) {
      if (call.detail && (!call.name || FILE_TOOL_NAMES.has(call.name.toLowerCase()))) {
        addDir(extractParentDir(call.detail))
      }
    }
  }
  return dirs
}

function stripMarkdownForPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const MARKDOWN_TABLE_PATTERN = /(?:^|\n)\|[^\n]+\|\r?\n\|\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|/m

function renderPromptWithFiles(prompt: string) {
  const pattern = /@\[([^[\]]+)\]/g
  const nodes: Array<string | { key: string; path: string; name: string }> = []
  let lastIndex = 0
  for (const match of prompt.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      nodes.push(prompt.slice(lastIndex, idx))
    }
    const filePath = match[1] ?? ""
    if (filePath) {
      const name = filePath.split(/[\\/]/).filter(Boolean).at(-1) ?? filePath
      nodes.push({ key: `${idx}-${filePath}`, path: filePath, name })
    }
    lastIndex = idx + match[0].length
  }
  if (lastIndex < prompt.length) {
    nodes.push(prompt.slice(lastIndex))
  }
  if (nodes.length === 0) {
    return MARKDOWN_TABLE_PATTERN.test(prompt) ? <MarkdownRenderer content={prompt} /> : prompt
  }
  return nodes.map((part, index) =>
    typeof part === "string" ? (
      MARKDOWN_TABLE_PATTERN.test(part) ? (
        <MarkdownRenderer key={`md-${index}`} content={part} />
      ) : (
        part
      )
    ) : (
      <Tooltip key={part.key} content={part.path}>
        <button
          type="button"
          className={styles.bubbleFileToken}
          onClick={() => openLocalFileWithToast(part.path)}
        >
          <FileIcon className={styles.bubbleFileIcon} size={13} />
          <span>{part.name}</span>
        </button>
      </Tooltip>
    ),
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
        <div className={styles.msgUserBubble}>{renderPromptWithFiles(prompt)}</div>
        <button
          type="button"
          className={`${styles.copyPromptBtn} ${copied ? styles.copied : ""}`}
          title={copied ? "Copied" : "Copy prompt"}
          aria-label={copied ? "Copied" : "Copy prompt"}
          onClick={copyPrompt}
        >
          {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
        </button>
      </div>
    </div>
  )
}

function formatToolDetail(name: string): string {
  const normalized = name.toLowerCase()
  switch (normalized) {
    case "shell":
      return "Execute terminal command"
    case "read":
      return "Read file contents"
    case "write":
      return "Create or overwrite file"
    case "edit":
      return "Modify file"
    case "apply_patch":
      return "Apply code patch"
    case "grep":
    case "search":
      return "Search in workspace"
    case "glob":
      return "Find matching files"
    case "webfetch":
      return "Fetch web content"
    case "lsp":
      return "Query language server"
    case "skill":
      return "Load skill instructions"
    case "todowrite":
      return "Update task list"
    case "question":
      return "Ask clarifying question"
    default:
      return "Run tool"
  }
}

function useSmoothedText(
  targetText: string,
  requestId?: string | null,
  revealedLengths?: Map<string, number>,
): string {
  const [displayedLength, setDisplayedLength] = useState(() => {
    if (!requestId || !revealedLengths?.has(requestId)) return targetText.length
    return Math.min(targetText.length, revealedLengths.get(requestId) ?? targetText.length)
  })
  const displayedRef = useRef(displayedLength)
  const carryRef = useRef(0)

  useEffect(() => {
    displayedRef.current = displayedLength
    if (requestId && revealedLengths) {
      revealedLengths.set(requestId, displayedLength)
    }
  }, [displayedLength, requestId, revealedLengths])

  useEffect(() => {
    if (displayedRef.current >= targetText.length) {
      if (displayedRef.current > targetText.length) {
        carryRef.current = 0
        setDisplayedLength(targetText.length)
      }
      return
    }

    let rafId = 0
    let lastTime = performance.now()

    const tick = (now: number) => {
      const elapsedSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const current = displayedRef.current
      const remaining = targetText.length - current
      if (remaining <= 0) {
        carryRef.current = 0
        return
      }

      const rate = Math.min(
        STREAMING_DISPLAY_CONFIG.MAX_CHARS_PER_SEC,
        STREAMING_DISPLAY_CONFIG.BASE_CHARS_PER_SEC +
          remaining * STREAMING_DISPLAY_CONFIG.BACKLOG_CATCHUP_FACTOR,
      )
      carryRef.current += rate * elapsedSec

      if (carryRef.current >= 1) {
        const step = Math.min(remaining, Math.floor(carryRef.current))
        carryRef.current -= step
        const next = current + step
        displayedRef.current = next
        setDisplayedLength(next)
        if (next >= targetText.length) {
          carryRef.current = 0
          return
        }
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [targetText])

  return targetText.slice(0, displayedLength)
}

function SmoothedHistoryMarkdown({
  content,
  requestId,
  revealedLengths,
  fallbackDirs,
  onOpenImage,
}: {
  content: string
  requestId?: string | null
  revealedLengths: Map<string, number>
  fallbackDirs?: readonly string[]
  onOpenImage?: (image: LightboxImage) => void
}) {
  const smoothed = useSmoothedText(content, requestId, revealedLengths)
  return <MarkdownRenderer content={smoothed} fallbackDirs={fallbackDirs} onOpenImage={onOpenImage} />
}

function CopyResponseButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard?.writeText(content).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }

  return (
    <div className={styles.aiResponseActions}>
      <button
        type="button"
        className={`${styles.copyResponseBtn} ${copied ? styles.copied : ""}`}
        title={copied ? "Copied" : "Copy response"}
        aria-label={copied ? "Copied" : "Copy response"}
        onClick={handleCopy}
      >
        {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  )
}

function TurnStatus({ message }: { message: string | null }) {
  if (!message) return null
  return <div className={styles.agentStatusLine} role={message === "Cancelled" ? "status" : undefined}>{message}</div>
}

function ToolDotClass(status: "pending" | "done" | "error") {
  if (status === "done") return styles.timelineDotDone
  if (status === "error") return styles.timelineDotError
  return styles.timelineDotPending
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
        <div className={styles.activityTimeline}>
          {toolCalls.map((call) => (
            <div
              key={call.callId}
              className={`${styles.timelineStep} ${call.status === "pending" ? styles.todoPending : ""}`}
            >
              <span className={`${styles.timelineDot} ${ToolDotClass(call.status)}`} aria-hidden="true" />
              <div className={styles.timelineCard}>
                <div className={styles.timelineHeader}>
                  <span className={styles.toolCallName}>
                    <span aria-hidden="true">{call.status === "done" ? "✓" : call.status === "error" ? "✕" : "○"}</span>{" "}
                    {call.name}
                    <span className={styles.srOnly}>{call.status === "done" ? ", done" : call.status === "error" ? ", failed" : ", not finished"}</span>
                  </span>
                  <span className={styles.toolCallDetail}>{formatToolDetail(call.name)}</span>
                </div>
                {call.detail && (
                  <div className={styles.timelineMetaRow} title={call.detail}>
                    <span className={styles.timelineMetaText}>{call.detail}</span>
                  </div>
                )}
                {call.output && (
                  <div
                    className={`${styles.timelineMetaRow} ${call.status === "error" ? styles.timelineMetaError : ""}`}
                    title={call.output}
                  >
                    <span className={styles.timelineMetaText}>{call.output}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function RuntimeTurn({
  liveTurn,
  workspacePath,
  revealedLengths,
  onOpenImage,
}: {
  liveTurn: TurnState
  workspacePath: string | null
  revealedLengths: Map<string, number>
  onOpenImage: (image: LightboxImage) => void
}) {
  const smoothedText = useSmoothedText(liveTurn.assistantText, liveTurn.requestId, revealedLengths)
  const liveToolCalls = liveTurn.toolCalls ?? []
  const fallbackDirs = extractTurnFallbackDirs(liveTurn.prompt, workspacePath, liveToolCalls)
  const isThinking = liveTurn.isStreaming && !liveTurn.permission && !liveTurn.question

  return (
    <>
      <UserPrompt
        prompt={liveTurn.prompt}
        images={liveTurn.images?.map((img) => ({ src: img.dataUrl, name: img.name }))}
        onOpenImage={onOpenImage}
      />
      <div className={styles.msgAiRow}>
        <ToolCallsCard toolCalls={liveToolCalls} />
        {isThinking && (
          <div className={styles.activityTimeline} aria-label="Activity">
            <div className={styles.timelineStep}>
              <span className={`${styles.timelineDot} ${styles.timelineDotMuted}`} aria-hidden="true" />
              <div className={styles.thinkingShimmer}>
                {liveTurn.toolStatus ? liveTurn.toolStatus : "Thinking…"}
              </div>
            </div>
          </div>
        )}
        {smoothedText && (
          <MarkdownRenderer content={smoothedText} fallbackDirs={fallbackDirs} onOpenImage={onOpenImage} />
        )}
        {!liveTurn.isStreaming && liveTurn.assistantText && (
          <CopyResponseButton content={liveTurn.assistantText} />
        )}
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
  const selectedFolderPath = usePromptSettingsStore((state) => state.selectedFolder?.path ?? null)
  const [pathProblems, setPathProblems] = useState<Record<string, string | null>>({})
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [hoveredTurnId, setHoveredTurnId] = useState<string | null>(null)
  const [revealedLengths] = useState(() => new Map<string, number>())
  const scrollAreaRef = useRef<HTMLDivElement>(null)
  const scrollContentRef = useRef<HTMLDivElement>(null)
  const turnElementsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const shouldAutoScrollRef = useRef(true)
  const scrollRafRef = useRef<number | null>(null)
  const prevTurnCountRef = useRef(0)
  const prevLiveRequestIdRef = useRef<string | null>(null)
  const prevPermissionIdRef = useRef<string | null>(null)
  const prevQuestionIdRef = useRef<string | null>(null)

  const scrollToBottom = () => {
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

  useEffect(() => {
    const contentEl = scrollContentRef.current
    if (!contentEl || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (shouldAutoScrollRef.current) {
        scrollToBottom()
      }
    })
    observer.observe(contentEl)
    return () => observer.disconnect()
  }, [])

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
      shouldAutoScrollRef.current = true
      scrollToBottom()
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
    liveTurn?.toolCalls?.length,
    liveTurn?.todos.length,
    liveTurn?.permission,
    liveTurn?.question,
  ])

  const runtimeTurns = liveTurn ? [...pendingHistoryTurns, liveTurn] : pendingHistoryTurns
  const minimapItems = [
    ...historyTurns
      .filter((turn) => Boolean(turn.prompt?.trim() || turn.assistantText?.trim()))
      .map((turn) => ({
        id: `history-${turn.userSeq}-${turn.assistantSeq}`,
        prompt: turn.prompt?.trim() || "Attached files",
        assistantPreview: stripMarkdownForPreview(turn.assistantText ?? ""),
      })),
    ...runtimeTurns
      .filter((turn) => Boolean(turn.prompt?.trim() || turn.assistantText?.trim()))
      .map((turn) => ({
        id: `live-${turn.requestId}`,
        prompt: turn.prompt?.trim() || "Attached files",
        assistantPreview: stripMarkdownForPreview(turn.assistantText ?? ""),
      })),
  ]

  const updateActiveTurnFromScroll = () => {
    const container = scrollAreaRef.current
    if (!container || minimapItems.length === 0) return
    const containerTop = container.getBoundingClientRect().top
    let bestId: string | null = minimapItems[0]?.id ?? null
    let bestOffset = Number.NEGATIVE_INFINITY
    for (const item of minimapItems) {
      const el = turnElementsRef.current.get(item.id)
      if (!el) continue
      const topOffset = el.getBoundingClientRect().top - containerTop
      if (topOffset <= 120 && topOffset > bestOffset) {
        bestOffset = topOffset
        bestId = item.id
      }
    }
    if (bestId) setActiveTurnId(bestId)
  }

  return (
    <div className={styles.chatContainer}>
      <div
        ref={scrollAreaRef}
        className={styles.chatScrollArea}
        tabIndex={-1}
        onScroll={() => {
          const el = scrollAreaRef.current
          if (!el) return
          shouldAutoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          updateActiveTurnFromScroll()
        }}
      >
        <div ref={scrollContentRef} className={styles.chatScrollContent}>
        {historyTurns.map((turn, index) => {
          const turnId = `history-${turn.userSeq}-${turn.assistantSeq}`
          return (
          <div
            key={turnId}
            ref={(el) => {
              if (el) turnElementsRef.current.set(turnId, el)
              else turnElementsRef.current.delete(turnId)
            }}
            className={styles.turnAnchor}
          >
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
              <ToolCallsCard toolCalls={turn.toolCalls} />
              {turn.assistantText && (
                <>
                  <SmoothedHistoryMarkdown
                    content={turn.assistantText}
                    requestId={turn.requestId}
                    revealedLengths={revealedLengths}
                    fallbackDirs={extractTurnFallbackDirs(turn.prompt, turn.workspacePath, turn.toolCalls)}
                    onOpenImage={setLightboxImage}
                  />
                  <CopyResponseButton content={turn.assistantText} />
                </>
              )}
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
          </div>
          )
        })}
        {runtimeTurns.map((turn) => {
          const turnId = `live-${turn.requestId}`
          return (
          <div
            key={turnId}
            ref={(el) => {
              if (el) turnElementsRef.current.set(turnId, el)
              else turnElementsRef.current.delete(turnId)
            }}
            className={styles.turnAnchor}
          >
            <RuntimeTurn
              liveTurn={turn}
              workspacePath={selectedFolderPath}
              revealedLengths={revealedLengths}
              onOpenImage={setLightboxImage}
            />
          </div>
          )
        })}
        </div>
      </div>

      {minimapItems.length > 0 && (
        <nav
          className={styles.minimapRail}
          aria-label="Prompt timeline"
          onMouseLeave={() => setHoveredTurnId(null)}
        >
          {minimapItems.map((item, idx) => {
            const focusedIndex = minimapItems.findIndex(
              (entry) => entry.id === (hoveredTurnId ?? activeTurnId ?? minimapItems[minimapItems.length - 1]?.id),
            )
            const dist = focusedIndex >= 0 ? Math.abs(idx - focusedIndex) : 99
            const isPrimary = dist === 0
            const isNeighbor = dist === 1 || dist === 2
            const isHovered = hoveredTurnId === item.id

            return (
              <div
                key={item.id}
                className={styles.minimapTickWrap}
                onMouseEnter={() => setHoveredTurnId(item.id)}
              >
                {isHovered && (
                  <div className={styles.minimapPopover} role="tooltip">
                    <div className={styles.minimapPopoverHeader}>
                      <span className={styles.minimapPopoverPrompt}>{item.prompt}</span>
                      <svg
                        className={styles.minimapPopoverIcon}
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1Z"
                          stroke="currentColor"
                          strokeWidth="1.25"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                    {item.assistantPreview && (
                      <div className={styles.minimapPopoverAnswer}>{item.assistantPreview}</div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className={`${styles.minimapTickBtn} ${isPrimary ? styles.minimapTickActive : ""} ${
                    isNeighbor ? styles.minimapTickNear : ""
                  }`}
                  aria-label={`Jump to prompt: ${item.prompt}`}
                  onClick={() => {
                    const targetEl = turnElementsRef.current.get(item.id)
                    targetEl?.scrollIntoView({ behavior: "smooth", block: "start" })
                    setActiveTurnId(item.id)
                  }}
                >
                  <span className={styles.minimapTickBar} />
                </button>
              </div>
            )
          })}
        </nav>
      )}

      <ImageLightbox
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        fallbackFocusRef={scrollAreaRef}
      />
    </div>
  )
}
