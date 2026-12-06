import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import type { PromptImageAttachment } from "../../../../../../contracts/commands"
import type { ApprovalMode } from "../../../../../../contracts/permissions"
import { useClickOutside } from "../../../../hooks/useClickOutside"
import {
  getPromptSendBlockedReason,
  toast,
  useChatStore,
  useProjectStore,
  usePromptSettingsStore,
} from "../../../../stores"
import { canManageQueuedPrompt } from "../../../../stores/workspace/chat.store"
import { ImageResizeError, resizeImageFile } from "../../../../utils/image-resize"
import { ApprovalModeMenu } from "./components/ApprovalModeMenu"
import { FolderSelectorMenu } from "./components/FolderSelectorMenu"
import { FullAccessModal } from "./components/FullAccessModal"
import { MessageQueueList } from "./components/MessageQueueList"
import { ModelEffortSelector } from "./components/ModelEffortSelector"
import { QuestionDock } from "./components/QuestionDock"
import styles from "./PromptBar.module.scss"

const SUPPORTED_IMAGE_MIMES = new Set<PromptImageAttachment["mime"]>([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
])
const MAX_PASTED_IMAGES = 4
const MAX_INPUT_IMAGE_BYTES = 20 * 1024 * 1024

interface MentionRange {
  start: number
  end: number
  query: string
}

interface WorkspaceFileOption {
  path: string
  name: string
  dir: string
}

function detectMention(text: string, caret: number): MentionRange | null {
  const before = text.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(before)
  if (!match) return null
  const query = match[1] ?? ""
  const atIndex = before.length - query.length - 1
  return { start: atIndex, end: caret, query }
}

export function PromptBar() {
  const [promptText, setPromptText] = useState("")
  const models = usePromptSettingsStore((state) => state.models)
  const isCatalogLoading = usePromptSettingsStore((state) => state.isCatalogLoading)
  const catalogError = usePromptSettingsStore((state) => state.catalogError)
  const selectedModel = usePromptSettingsStore((state) => state.selectedModel)
  const selectedEffort = usePromptSettingsStore((state) => state.selectedEffort)
  const approvalMode = usePromptSettingsStore((state) => state.approvalMode)
  const skipFullAccessWarning = usePromptSettingsStore((state) => state.skipFullAccessWarning)
  const selectedFolder = usePromptSettingsStore((state) => state.selectedFolder)
  const recentFolders = usePromptSettingsStore((state) => state.recentFolders)
  const {
    loadModelCatalog,
    setSelectedModel,
    setSelectedEffort,
    setApprovalMode,
    setSkipFullAccessWarning,
    selectFolder,
    clearSelectedFolder,
  } = usePromptSettingsStore((state) => state.actions)

  const selectedProjectId = useProjectStore((state) => state.selectedProjectId)
  const activeSessionId = useProjectStore((state) => state.activeSessionId)
  const shouldFocusPrompt = useProjectStore((state) => state.shouldFocusPrompt)
  const { createSessionForPrompt, clearPromptFocus } = useProjectStore((state) => state.actions)
  const sessionKey = activeSessionId ? String(activeSessionId) : ""
  const isStreaming = useChatStore((state) => Boolean(sessionKey && state.turns[sessionKey]?.isStreaming))
  const activePermission = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.permission ?? null : null))
  const activeQuestion = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.question ?? null : null))
  const activeRequestId = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.requestId ?? null : null))
  const queuedPrompts = useChatStore((state) => state.queuedPrompts)
  const { sendPrompt, stopGeneration, sendQueuedPromptNow, deleteQueuedPrompt, respondToPermission, respondToQuestion } =
    useChatStore((state) => state.actions)

  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false)
  const [isFullAccessModalOpen, setIsFullAccessModalOpen] = useState(false)
  const [dontWarnAgain, setDontWarnAgain] = useState(false)
  const [pastedImages, setPastedImages] = useState<PromptImageAttachment[]>([])
  const [pendingImageCount, setPendingImageCount] = useState(0)
  const [mentionRange, setMentionRange] = useState<MentionRange | null>(null)
  const [mentionFiles, setMentionFiles] = useState<WorkspaceFileOption[]>([])
  const [mentionIndex, setMentionIndex] = useState(0)
  const hasActiveDock = Boolean(sessionKey && activeRequestId && (activePermission || activeQuestion))

  const isCreatingSessionRef = useRef(false)
  const attachMenuRef = useRef<HTMLDivElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const pastedImagesRef = useRef<PromptImageAttachment[]>([])
  const pendingImageCountRef = useRef(0)
  const imageResizeQueueRef = useRef<Promise<void>>(Promise.resolve())
  const draftGenerationRef = useRef(0)
  const previousShouldFocusRef = useRef(false)

  const updatePastedImages = (
    update: (current: PromptImageAttachment[]) => PromptImageAttachment[],
  ) => {
    const next = update(pastedImagesRef.current)
    pastedImagesRef.current = next
    setPastedImages(next)
  }

  useClickOutside(attachMenuRef, () => setIsAttachMenuOpen(false))
  useClickOutside(mentionMenuRef, () => setMentionRange(null))

  useEffect(() => {
    draftGenerationRef.current += 1
  }, [selectedProjectId, activeSessionId])

  useEffect(() => {
    if (shouldFocusPrompt && !previousShouldFocusRef.current) {
      draftGenerationRef.current += 1
    }
    previousShouldFocusRef.current = shouldFocusPrompt
  }, [shouldFocusPrompt])

  useEffect(() => {
    const syncHeight = () => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = "auto"
      const maxHeight = Math.min(220, Math.max(96, Math.round(window.innerHeight * 0.28)))
      const nextHeight = Math.min(el.scrollHeight, maxHeight)
      el.style.height = `${Math.max(40, nextHeight)}px`
      el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden"
    }
    syncHeight()
    window.addEventListener("resize", syncHeight)
    return () => window.removeEventListener("resize", syncHeight)
  }, [promptText])

  useEffect(() => {
    if (!shouldFocusPrompt || hasActiveDock) return
    const frameId = requestAnimationFrame(() => {
      textareaRef.current?.focus()
      clearPromptFocus()
    })
    return () => cancelAnimationFrame(frameId)
  }, [shouldFocusPrompt, hasActiveDock, clearPromptFocus])

  useEffect(() => {
    if (!mentionRange || !selectedFolder?.path) {
      setMentionFiles([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.desktop
        ?.searchWorkspaceFiles?.(selectedFolder.path, mentionRange.query)
        .then((files) => {
          if (cancelled) return
          setMentionFiles(files ?? [])
          setMentionIndex(0)
        })
        .catch(() => {
          if (!cancelled) setMentionFiles([])
        })
    }, 70)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mentionRange, selectedFolder?.path])

  useEffect(() => {
    if (!activePermission || !activeRequestId || !sessionKey) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return
        if (mentionRange) return
        event.preventDefault()
        respondToPermission(sessionKey, activeRequestId, activePermission.id, "deny")
      } else if (
        event.key === "Enter" &&
        !event.isComposing &&
        event.keyCode !== 229 &&
        !event.repeat &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !mentionRange &&
        promptText.trim().length === 0 &&
        pastedImagesRef.current.length === 0 &&
        pendingImageCountRef.current === 0
      ) {
        const focusedElement = document.activeElement
        if (focusedElement && focusedElement !== document.body && focusedElement !== textareaRef.current) return
        event.preventDefault()
        respondToPermission(sessionKey, activeRequestId, activePermission.id, "allow")
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activePermission, activeRequestId, sessionKey, mentionRange, promptText, pastedImages.length, respondToPermission])

  const catalogModel = models.find((model) => model.modelName === selectedModel)
  const activeQueue = sessionKey ? (queuedPrompts[sessionKey] ?? []) : []
  const hasPromptText = promptText.trim().length > 0 || pastedImages.length > 0 || pendingImageCount > 0
  const showPauseButton = isStreaming && Boolean(activeSessionId) && !hasPromptText
  const sendBlockedReason = pendingImageCount > 0
    ? "Wait for attached images to finish resizing."
    : getPromptSendBlockedReason({
        catalogError,
        isCatalogLoading,
        models,
        selectedModel,
      })

  const insertMentionFile = (filePath: string) => {
    if (!mentionRange) return
    const insertion = `@${filePath} `
    const nextText = `${promptText.slice(0, mentionRange.start)}${insertion}${promptText.slice(mentionRange.end)}`
    const nextCaret = mentionRange.start + insertion.length
    setPromptText(nextText)
    setMentionRange(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const submitPrompt = async () => {
    if (pendingImageCountRef.current > 0) {
      toast.error("Wait for attached images to finish resizing.")
      return
    }
    const trimmed = promptText.trim()
    const imagesToSend = pastedImagesRef.current
    if ((!trimmed && imagesToSend.length === 0) || isCreatingSessionRef.current) return
    if (sendBlockedReason || !catalogModel?.id || !Number.isInteger(catalogModel.id) || catalogModel.id < 1) {
      toast.error(sendBlockedReason || "Select a model first.")
      return
    }
    const prompt = trimmed || "Analyze the attached image."

    let targetSessionId = activeSessionId
    if (!targetSessionId) {
      if (!selectedProjectId) return
      isCreatingSessionRef.current = true
      try {
        targetSessionId = await createSessionForPrompt(selectedProjectId, prompt)
      } finally {
        isCreatingSessionRef.current = false
      }
      if (!targetSessionId) return
    }

    setPromptText("")
    updatePastedImages(() => [])
    setMentionRange(null)
    sendPrompt({
      sessionId: String(targetSessionId),
      prompt,
      model: selectedModel,
      modelId: catalogModel.id,
      ...(catalogModel.capabilities.reasoning ? { reasoningEffort: selectedEffort.toLowerCase() } : {}),
      workspacePath: selectedFolder?.path,
      approvalMode,
      ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
    })
  }

  const handleTextareaPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? [])
    const imageFiles = items
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (imageFiles.length === 0) return

    event.preventDefault()
    if (isCreatingSessionRef.current) {
      toast.error("Wait for the new chat to finish before attaching images.")
      return
    }
    const remaining = MAX_PASTED_IMAGES - pastedImagesRef.current.length - pendingImageCountRef.current
    if (remaining <= 0) {
      toast.error(`You can attach up to ${MAX_PASTED_IMAGES} images per prompt.`)
      return
    }
    const filesToProcess = imageFiles.slice(0, remaining)
    const pasteDraftGeneration = draftGenerationRef.current
    const pasteProjectId = useProjectStore.getState().selectedProjectId
    const pasteSessionId = useProjectStore.getState().activeSessionId
    pendingImageCountRef.current += filesToProcess.length
    setPendingImageCount(pendingImageCountRef.current)

    imageResizeQueueRef.current = imageResizeQueueRef.current.then(async () => {
      const nextAttachments: PromptImageAttachment[] = []
      for (const file of filesToProcess) {
        const mime = file.type as PromptImageAttachment["mime"]
        if (!SUPPORTED_IMAGE_MIMES.has(mime)) {
          toast.error(`Unsupported image format: ${file.type || "unknown"}`)
          continue
        }
        if (file.size > MAX_INPUT_IMAGE_BYTES) {
          toast.error(`Image is too large to resize (max 20 MB): ${file.name || "pasted image"}`)
          continue
        }
        try {
          nextAttachments.push(await resizeImageFile(file))
        } catch (error) {
          toast.error(error instanceof ImageResizeError ? error.message : "Could not resize pasted image.")
        }
      }
      const projectState = useProjectStore.getState()
      const isSameDraft =
        draftGenerationRef.current === pasteDraftGeneration &&
        projectState.selectedProjectId === pasteProjectId &&
        projectState.activeSessionId === pasteSessionId
      if (nextAttachments.length > 0 && isSameDraft) {
        updatePastedImages((current) => [...current, ...nextAttachments].slice(0, MAX_PASTED_IMAGES))
      }
    }).catch(() => {
      toast.error("Could not resize pasted image.")
    }).finally(() => {
      pendingImageCountRef.current = Math.max(0, pendingImageCountRef.current - filesToProcess.length)
      setPendingImageCount(pendingImageCountRef.current)
    })
  }

  const handleSelectApprovalMode = (mode: ApprovalMode) => {
    if (mode === "full-access" && approvalMode !== "full-access" && !skipFullAccessWarning) {
      setDontWarnAgain(false)
      setIsFullAccessModalOpen(true)
      return
    }
    setApprovalMode(mode)
  }

  const handleConfirmFullAccess = () => {
    if (dontWarnAgain) {
      setSkipFullAccessWarning(true)
    }
    setApprovalMode("full-access")
    setIsFullAccessModalOpen(false)
  }

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
    if (mentionRange) {
      if (event.key === "Escape") {
        event.preventDefault()
        setMentionRange(null)
        return
      }
      if (mentionFiles.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault()
          setMentionIndex((prev) => (prev + 1) % mentionFiles.length)
          return
        }
        if (event.key === "ArrowUp") {
          event.preventDefault()
          setMentionIndex((prev) => (prev - 1 + mentionFiles.length) % mentionFiles.length)
          return
        }
        if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
          event.preventDefault()
          const chosen = mentionFiles[mentionIndex] ?? mentionFiles[0]
          if (chosen) insertMentionFile(chosen.path)
          return
        }
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void submitPrompt()
    }
  }

  const handleAttachMock = (attachmentType: "file" | "folder") => {
    alert(`Attached: ${attachmentType === "file" ? "service.go" : "internal/refund/"}`)
    setIsAttachMenuOpen(false)
  }

  return (
    <div className={styles.promptFooter}>
      <div className={styles.promptContainer}>
        {!hasActiveDock && mentionRange && (
          <div ref={mentionMenuRef} className={styles.mentionPopover} role="listbox" aria-label="Workspace files">
            {!selectedFolder?.path ? (
              <div className={styles.mentionEmpty}>Select a workspace folder below to search files with @</div>
            ) : mentionFiles.length === 0 ? (
              <div className={styles.mentionEmpty}>No matching files in {selectedFolder.name}</div>
            ) : (
              mentionFiles.map((file, idx) => (
                <button
                  key={file.path}
                  type="button"
                  role="option"
                  aria-selected={idx === mentionIndex}
                  className={`${styles.mentionItem} ${idx === mentionIndex ? styles.mentionItemActive : ""}`}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    insertMentionFile(file.path)
                  }}
                  onMouseEnter={() => setMentionIndex(idx)}
                >
                  <span className={styles.mentionFileName}>{file.name}</span>
                  {file.dir && <span className={styles.mentionFileDir}>{file.dir}</span>}
                </button>
              ))
            )}
          </div>
        )}
        {activePermission && activeRequestId && sessionKey && (
          <section className={styles.permissionDock} aria-live="polite">
            <div className={styles.permissionDockHeader}>
              <div className={styles.permissionDockToolRow}>
                <span className={styles.permissionDockToolIcon} aria-hidden="true">
                  {activePermission.tool === "shell" ? (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.3" />
                      <path d="m4.75 6.25 2.25 1.75-2.25 1.75M8.25 10h2.75" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                      <path
                        d="M8 1.8 2.8 4v3.8c0 3.3 2.2 5.7 5.2 6.5 3-.8 5.2-3.2 5.2-6.5V4L8 1.8Z"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </span>
                <span className={styles.permissionDockToolName}>
                  {activePermission.tool === "shell"
                    ? "Terminal"
                    : activePermission.tool.charAt(0).toUpperCase() + activePermission.tool.slice(1)}
                </span>
              </div>
              <button type="button" className={styles.dockStopButton} onClick={() => stopGeneration(sessionKey)}>
                <span className={styles.dockStopIcon} aria-hidden="true" />
                Stop
              </button>
            </div>
            <div className={styles.permissionDockPrompt}>
              {activePermission.reason || `Allow ${activePermission.tool} to ${activePermission.action}?`}
            </div>
            {activePermission.resource && (
              <pre className={styles.permissionDockResource}>
                <code>{activePermission.resource}</code>
              </pre>
            )}
            <div className={styles.permissionDockActions}>
              <button
                type="button"
                className={styles.permissionDenyBtn}
                onClick={() => respondToPermission(sessionKey, activeRequestId, activePermission.id, "deny")}
              >
                <span>Deny</span>
                <kbd className={styles.permissionKbd}>Esc</kbd>
              </button>
              <button
                type="button"
                className={styles.permissionAllowBtn}
                onClick={() => respondToPermission(sessionKey, activeRequestId, activePermission.id, "allow")}
              >
                <span>Allow once</span>
                <kbd className={styles.permissionKbdPrimary} aria-hidden="true">↵</kbd>
              </button>
            </div>
          </section>
        )}
        {!activePermission && activeQuestion && activeRequestId && sessionKey && (
          <QuestionDock
            key={`${sessionKey}:${activeRequestId}:${activeQuestion.id}`}
            className={styles.permissionDock}
            questions={[activeQuestion]}
            onStop={() => stopGeneration(sessionKey)}
            onAnswer={(questionId, answer) => {
              respondToQuestion(sessionKey, activeRequestId, questionId, answer)
            }}
          />
        )}
        {/* Keep the composer mounted so its draft and image state survive a dock. */}
        <div className={styles.composer} hidden={hasActiveDock}>
          <div className={styles.promptCard}>
          {activeQueue.length > 0 && activeSessionId && (
            <MessageQueueList
              items={activeQueue}
              canManageItem={(item) => canManageQueuedPrompt(sessionKey, item)}
              onSendNow={(requestId) => sendQueuedPromptNow(sessionKey, requestId)}
              onEdit={(item) => {
                const queuedItem = useChatStore.getState().queuedPrompts[sessionKey]?.find(
                  (queued) => queued.requestId === item.requestId,
                )
                if (!queuedItem || !canManageQueuedPrompt(sessionKey, queuedItem)) return
                setPromptText(queuedItem.prompt)
                deleteQueuedPrompt(sessionKey, item.requestId)
                requestAnimationFrame(() => {
                  const el = textareaRef.current
                  if (!el) return
                  el.focus()
                  el.setSelectionRange(el.value.length, el.value.length)
                })
              }}
              onDelete={(requestId) => deleteQueuedPrompt(sessionKey, requestId)}
            />
          )}

          {pastedImages.length > 0 && (
            <div className={styles.imagePreviewStrip} aria-label="Attached images">
              {pastedImages.map((img, idx) => (
                <div key={`${img.name}-${idx}`} className={styles.imagePreviewItem}>
                  <img src={img.dataUrl} alt={img.name} className={styles.imagePreviewThumb} />
                  <button
                    type="button"
                    className={styles.imagePreviewRemove}
                    aria-label={`Remove ${img.name}`}
                    onClick={() => updatePastedImages((current) => current.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            className={styles.promptTextarea}
            placeholder={
              isStreaming
                ? "Type next message (Enter sends or queues while streaming)..."
                : "Reply or assign next task. Type @ to search files or paste an image"
            }
            rows={2}
            value={promptText}
            onChange={(event) => {
              const nextValue = event.target.value
              setPromptText(nextValue)
              setMentionRange(detectMention(nextValue, event.target.selectionStart ?? nextValue.length))
            }}
            onClick={(event) => {
              const el = event.currentTarget
              setMentionRange(detectMention(el.value, el.selectionStart ?? el.value.length))
            }}
            onKeyDown={handleTextareaKeyDown}
            onPaste={handleTextareaPaste}
          />

          <div className={styles.promptToolbar}>
            <div className={styles.toolbarLeftGroup}>
              <div className={styles.attachMenuContainer} ref={attachMenuRef}>
                <button
                  type="button"
                  className={styles.attachButton}
                  onClick={() => setIsAttachMenuOpen((prev) => !prev)}
                  title="Add files or folders"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M8 3v10M3 8h10"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>

                {isAttachMenuOpen && (
                  <div className={styles.attachDropdown}>
                    <button
                      type="button"
                      className={styles.attachOption}
                      onClick={() => handleAttachMock("file")}
                    >
                      <span>📄 Add files...</span>
                    </button>
                    <button
                      type="button"
                      className={styles.attachOption}
                      onClick={() => handleAttachMock("folder")}
                    >
                      <span>📁 Add folder...</span>
                    </button>
                  </div>
                )}
              </div>

              <ApprovalModeMenu approvalMode={approvalMode} onSelectMode={handleSelectApprovalMode} />
            </div>

            <div className={styles.toolbarActions}>
              <ModelEffortSelector
                models={models}
                selectedModel={selectedModel}
                selectedEffort={selectedEffort}
                isCatalogLoading={isCatalogLoading}
                catalogError={catalogError}
                onSelectModel={setSelectedModel}
                onSelectEffort={setSelectedEffort}
                onRetryCatalog={() => void loadModelCatalog()}
              />

              {showPauseButton ? (
                <button
                  type="button"
                  className={`${styles.sendButton} ${styles.pauseButton}`}
                  onClick={() => stopGeneration(sessionKey)}
                  title="Stop generation"
                  aria-label="Stop generation"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.4" fill="currentColor" />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.sendButton}
                  disabled={Boolean(sendBlockedReason)}
                  onClick={() => void submitPrompt()}
                  title={sendBlockedReason ?? "Send prompt"}
                  aria-label="Send prompt"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M8 13V3M3 8l5-5 5 5"
                      stroke="white"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>
          </div>

          <FolderSelectorMenu
            selectedFolder={selectedFolder}
            recentFolders={recentFolders}
            onSelectFolder={(folder) => selectFolder(folder, activeSessionId)}
            onClearFolder={() => clearSelectedFolder(activeSessionId)}
          />
        </div>
      </div>

      <FullAccessModal
        isOpen={isFullAccessModalOpen}
        dontWarnAgain={dontWarnAgain}
        onDontWarnAgainChange={setDontWarnAgain}
        onCancel={() => setIsFullAccessModalOpen(false)}
        onConfirm={handleConfirmFullAccess}
      />
    </div>
  )
}
