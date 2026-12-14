import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ApprovalMode } from "../../../../../../contracts/permissions"
import { CloseIcon, PlusIcon, SendArrowIcon, StopSquareIcon } from "../../../../assets/icons"
import { DESKTOP_MESSAGES } from "../../../../constants"
import { ImageLightbox, type LightboxImage } from "../../../../components/ui/ImageLightbox/ImageLightbox"
import { Tooltip } from "../../../../components/ui/Tooltip/Tooltip"
import {
  getPromptSendBlockedReason,
  toast,
  useChatStore,
  useCustomizeStore,
  useProjectStore,
  usePromptSettingsStore,
  type PastedTextChip,
  type PromptSegment,
  type ProjectDraft,
  type SessionSettings,
} from "../../../../stores"
import { canManageQueuedPrompt } from "../../../../stores/workspace/chat.store"
import { ApprovalModeMenu } from "./components/ApprovalModeMenu"
import { FolderSelectorMenu } from "./components/FolderSelectorMenu"
import { FullAccessModal } from "./components/FullAccessModal"
import { ImagePreviewStrip } from "./components/ImagePreviewStrip"
import { MentionPopover } from "./components/MentionPopover"
import { MessageQueueList } from "./components/MessageQueueList"
import { ModelEffortSelector } from "./components/ModelEffortSelector"
import { PermissionDock } from "./components/PermissionDock"
import { QuestionDock } from "./components/QuestionDock"
import { useWindowFileDrop } from "../../../../hooks/useWindowFileDrop"
import { openLocalFileWithToast } from "../../../../utils/open-local-file"
import { useImageAttachments } from "./hooks/useImageAttachments"
import { usePermissionShortcuts } from "./hooks/usePermissionShortcuts"
import { usePromptEditor } from "./hooks/usePromptEditor"
import styles from "./PromptBar.module.scss"
import {
  createInlineFileElement,
  isImageFilePath,
  normalizeModifiedFileTokens,
  placeCaretAtEnd,
  segmentsToPlainText,
  segmentsToSubmitPrompt,
  serializeEditor,
  type InlineFileClassNames,
} from "./utils/editor-segments"
import { buildLongPasteTitle, createInlineTableElement, parseMarkdownTable } from "./utils/table-paste"

export function PromptBar() {
  const [hasEditorContent, setHasEditorContent] = useState(false)
  const [pastedTextChips, setPastedTextChips] = useState<PastedTextChip[]>([])
  const [isEditorExpanded, setIsEditorExpanded] = useState(false)
  const [isEditorOverflowing, setIsEditorOverflowing] = useState(false)
  const models = usePromptSettingsStore((state) => state.models)
  const isCatalogLoading = usePromptSettingsStore((state) => state.isCatalogLoading)
  const catalogError = usePromptSettingsStore((state) => state.catalogError)
  const selectedModel = usePromptSettingsStore((state) => state.selectedModel)
  const selectedEffort = usePromptSettingsStore((state) => state.selectedEffort)
  const approvalMode = usePromptSettingsStore((state) => state.approvalMode)
  const selectedFolder = usePromptSettingsStore((state) => state.selectedFolder)
  const recentFolders = usePromptSettingsStore((state) => state.recentFolders)
  const {
    setSelectedModel,
    setSelectedEffort,
    setApprovalMode,
    setSkipFullAccessWarning,
    selectFolder,
    clearSelectedFolder,
    updateProjectDraft,
    promoteDraftToSession,
    updateSessionSettings,
  } = usePromptSettingsStore((state) => state.actions)

  const selectedProjectId = useProjectStore((state) => state.selectedProjectId)
  const activeSessionId = useProjectStore((state) => state.activeSessionId)
  const shouldFocusPrompt = useProjectStore((state) => state.shouldFocusPrompt)
  const { createSessionForPrompt, clearPromptFocus } = useProjectStore((state) => state.actions)

  const sessionKey = activeSessionId ? String(activeSessionId) : ""
  const warningSessionKey = activeSessionId ?? (selectedProjectId ? `draft:${selectedProjectId}` : "")
  const skipFullAccessWarning = usePromptSettingsStore((state) =>
    Boolean(warningSessionKey && state.skipFullAccessWarningSessions[warningSessionKey]),
  )
  const isStreaming = useChatStore((state) => Boolean(sessionKey && state.turns[sessionKey]?.isStreaming))
  const activePermission = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.permission ?? null : null))
  const activeQuestion = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.question ?? null : null))
  const activeRequestId = useChatStore((state) => (sessionKey ? state.turns[sessionKey]?.requestId ?? null : null))
  const queuedPrompts = useChatStore((state) => state.queuedPrompts)
  const { sendPrompt, stopGeneration, sendQueuedPromptNow, deleteQueuedPrompt, respondToPermission, respondToQuestion } =
    useChatStore((state) => state.actions)

  const isCustomizeOpen = useCustomizeStore((state) => state.isOpen)

  const [isFullAccessModalOpen, setIsFullAccessModalOpen] = useState(false)
  const [dontWarnAgain, setDontWarnAgain] = useState(false)
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)

  const hasActiveDock = Boolean(sessionKey && activeRequestId && (activePermission || activeQuestion))

  const isCreatingSessionRef = useRef(false)
  const editorRef = useRef<HTMLDivElement>(null)
  const draftGenerationRef = useRef(0)
  const previousShouldFocusRef = useRef(false)

  const inlineFileClasses = useMemo<InlineFileClassNames>(
    () => ({
      tokenClass: styles.inlineFileToken ?? "",
      iconClass: styles.inlineFileIcon ?? "",
      nameClass: styles.inlineFileName ?? "",
      removeClass: styles.inlineFileRemove ?? "",
    }),
    [],
  )

  const syncActiveTargetSettings = useCallback(
    (patch: Partial<ProjectDraft> & Partial<SessionSettings>) => {
      const { selectedProjectId: pid, activeSessionId: sid } = useProjectStore.getState()
      if (sid === null && pid) {
        updateProjectDraft(pid, patch)
      } else if (sid !== null) {
        updateSessionSettings(sid, patch)
      }
    },
    [updateProjectDraft, updateSessionSettings],
  )

  const {
    pastedImages,
    pastedImagesRef,
    pendingImageCount,
    pendingImageCountRef,
    setImagesDirect,
    updatePastedImages,
    enqueueImageFiles,
  } = useImageAttachments({
    draftGenerationRef,
    isCreatingSessionRef,
    onImagesChanged: (images) => syncActiveTargetSettings({ images }),
  })

  const measureEditorOverflow = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    const prevMinHeight = el.style.minHeight
    el.style.minHeight = "0px"
    const naturalHeight = el.scrollHeight
    el.style.minHeight = prevMinHeight
    const overflows = naturalHeight > 140
    setIsEditorOverflowing(overflows)
    if (!overflows) {
      setIsEditorExpanded(false)
    }
  }, [])

  const syncStoreFromEditor = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    const segments = serializeEditor(el)
    const plainText = segmentsToPlainText(segments)
    const hasContent = segments.some((s) => s.type === "file" || s.type === "table" || s.text.length > 0)
    setHasEditorContent(hasContent)
    if (!hasContent) {
      setIsEditorExpanded(false)
      setIsEditorOverflowing(false)
    }
    syncActiveTargetSettings({ promptText: plainText, segments })
    requestAnimationFrame(measureEditorOverflow)
  }, [measureEditorOverflow, syncActiveTargetSettings])

  const renderSegmentsToEditor = useCallback(
    (segments: readonly PromptSegment[], fallbackText = "") => {
      const el = editorRef.current
      if (!el) return
      el.textContent = ""
      if (segments.length > 0) {
        for (const seg of segments) {
          if (seg.type === "text") {
            el.appendChild(document.createTextNode(seg.text))
          } else if (seg.type === "file") {
            el.appendChild(createInlineFileElement(seg.path, seg.name, inlineFileClasses))
          } else {
            const rows = parseMarkdownTable(seg.markdown)
            el.appendChild(
              rows
                ? createInlineTableElement(rows, styles.inlineTableWrap ?? "")
                : document.createTextNode(seg.markdown),
            )
          }
        }
      } else if (fallbackText) {
        el.appendChild(document.createTextNode(fallbackText))
      }
      const hasContent =
        segments.some((s) => s.type === "file" || s.type === "table" || s.text.length > 0) ||
        fallbackText.length > 0
      setHasEditorContent(hasContent)
      if (!hasContent) {
        setIsEditorExpanded(false)
        setIsEditorOverflowing(false)
      }
      requestAnimationFrame(measureEditorOverflow)
    },
    [inlineFileClasses, measureEditorOverflow],
  )

  const submitPromptRef = useRef<() => void>(() => {})

  const updatePastedChips = useCallback(
    (updater: (prev: PastedTextChip[]) => PastedTextChip[]) => {
      setPastedTextChips((prev) => {
        const next = updater(prev)
        syncActiveTargetSettings({ pastedTextChips: next })
        return next
      })
    },
    [syncActiveTargetSettings],
  )

  const handleLongTextPaste = useCallback(
    (content: string) => {
      updatePastedChips((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: buildLongPasteTitle(content),
          content,
        },
      ])
    },
    [updatePastedChips],
  )

  const handleTablePaste = useCallback(() => {
    requestAnimationFrame(() => {
      const el = editorRef.current
      if (!el) return
      measureEditorOverflow()
      if (el.scrollHeight > 180) {
        setIsEditorExpanded(true)
      }
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
    })
  }, [measureEditorOverflow])

  const {
    isAttachMenuOpen,
    setIsAttachMenuOpen,
    mentionRange,
    setMentionRange,
    mentionFiles,
    mentionIndex,
    setMentionIndex,
    setCurrentSubDir,
    isUnifiedMenuOpen,
    attachMenuRef,
    mentionMenuRef,
    refreshMentionFromSelection,
    insertMentionPaths,
    handleBrowseFiles,
    handleEditorCopyOrCut,
    handleEditorPaste,
    handleEditorKeyDown,
  } = usePromptEditor({
    editorRef,
    hasActiveDock,
    selectedFolderPath: selectedFolder?.path,
    inlineFileClasses,
    tableWrapClass: styles.inlineTableWrap ?? "",
    syncStoreFromEditor,
    enqueueImageFiles,
    onLongTextPaste: handleLongTextPaste,
    onTablePaste: handleTablePaste,
    onSubmit: () => submitPromptRef.current(),
  })

  useEffect(() => {
    draftGenerationRef.current += 1
    setIsEditorExpanded(false)
    setIsEditorOverflowing(false)
    if (activeSessionId === null && selectedProjectId) {
      const draft = usePromptSettingsStore.getState().drafts[selectedProjectId]
      renderSegmentsToEditor(draft?.segments ?? [], draft?.promptText ?? "")
      setImagesDirect(draft?.images ?? [])
      setPastedTextChips(draft?.pastedTextChips ?? [])
    } else if (activeSessionId !== null) {
      const saved = usePromptSettingsStore.getState().sessionSettings[activeSessionId]
      renderSegmentsToEditor(saved?.segments ?? [], saved?.promptText ?? "")
      setImagesDirect(saved?.images ?? [])
      setPastedTextChips(saved?.pastedTextChips ?? [])
    } else {
      renderSegmentsToEditor([], "")
      setImagesDirect([])
      setPastedTextChips([])
    }
    setMentionRange(null)
  }, [selectedProjectId, activeSessionId, renderSegmentsToEditor, setImagesDirect, setMentionRange])

  useEffect(() => {
    if (shouldFocusPrompt && !previousShouldFocusRef.current) {
      draftGenerationRef.current += 1
    }
    previousShouldFocusRef.current = shouldFocusPrompt
  }, [shouldFocusPrompt])

  useEffect(() => {
    if (!shouldFocusPrompt || hasActiveDock) return
    const frameId = requestAnimationFrame(() => {
      if (editorRef.current) placeCaretAtEnd(editorRef.current)
      clearPromptFocus()
    })
    return () => cancelAnimationFrame(frameId)
  }, [shouldFocusPrompt, hasActiveDock, clearPromptFocus])

  usePermissionShortcuts({
    activePermissionId: activePermission?.id ?? null,
    activeRequestId,
    sessionKey,
    hasMentionMenu: Boolean(mentionRange),
    editorRef,
    onDecision: respondToPermission,
  })

  const isDraggingOver = useWindowFileDrop(hasActiveDock || isCustomizeOpen, (droppedFiles) => {
    const imageFiles: File[] = []
    const nonImagePaths: string[] = []
    for (const file of droppedFiles) {
      if (file.type.startsWith("image/") || isImageFilePath(file.name)) {
        imageFiles.push(file)
      } else {
        const resolved =
          window.desktop?.getPathForFile?.(file) ||
          (file as File & { path?: string }).path ||
          file.name
        if (resolved) nonImagePaths.push(resolved)
      }
    }
    if (imageFiles.length > 0) enqueueImageFiles(imageFiles)
    if (nonImagePaths.length > 0) insertMentionPaths(nonImagePaths)
  })

  const catalogModel = models.find((model) => model.modelName === selectedModel)
  const activeQueue = sessionKey ? (queuedPrompts[sessionKey] ?? []) : []
  const hasPromptText =
    hasEditorContent || pastedImages.length > 0 || pendingImageCount > 0 || pastedTextChips.length > 0
  const showPauseButton = isStreaming && Boolean(activeSessionId) && !hasPromptText
  const sendBlockedReason = pendingImageCount > 0
    ? DESKTOP_MESSAGES.FILES.WAIT_IMAGE_RESIZE
    : getPromptSendBlockedReason({ catalogError, isCatalogLoading, models, selectedModel })

  const submitPrompt = async () => {
    if (pendingImageCountRef.current > 0) {
      toast.error(DESKTOP_MESSAGES.FILES.WAIT_IMAGE_RESIZE)
      return
    }
    const el = editorRef.current
    const segments = el ? serializeEditor(el) : []
    const composedEditor = segmentsToSubmitPrompt(segments)
    const composed = [...pastedTextChips.map((chip) => chip.content.trim()), composedEditor]
      .filter(Boolean)
      .join("\n\n")
    const imagesToSend = pastedImagesRef.current
    if ((!composed && imagesToSend.length === 0) || isCreatingSessionRef.current) return
    if (sendBlockedReason || !catalogModel?.id || !Number.isInteger(catalogModel.id) || catalogModel.id < 1) {
      toast.error(sendBlockedReason || DESKTOP_MESSAGES.MODELS.SELECT_MODEL_FIRST)
      return
    }
    const prompt = composed || "Analyze the attached image."

    let targetSessionId = activeSessionId
    if (!targetSessionId) {
      if (!selectedProjectId) return
      isCreatingSessionRef.current = true
      try {
        targetSessionId = await createSessionForPrompt(selectedProjectId, prompt)
        if (targetSessionId) promoteDraftToSession(selectedProjectId, targetSessionId)
      } finally {
        isCreatingSessionRef.current = false
      }
      if (!targetSessionId) return
    }

    renderSegmentsToEditor([], "")
    setImagesDirect([])
    setPastedTextChips([])
    setIsEditorExpanded(false)
    setIsEditorOverflowing(false)
    updateSessionSettings(String(targetSessionId), {
      promptText: "",
      images: [],
      segments: [],
      pastedTextChips: [],
    })
    setMentionRange(null)
    sendPrompt({
      sessionId: String(targetSessionId),
      prompt,
      model: selectedModel,
      modelId: catalogModel.id,
      ...(selectedEffort ? { reasoningEffort: selectedEffort.toLowerCase() } : {}),
      workspacePath: selectedFolder?.path,
      approvalMode,
      ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
    })
  }

  const handleSelectApprovalMode = (mode: ApprovalMode) => {
    if (mode === "full-access" && approvalMode !== "full-access" && !skipFullAccessWarning) {
      setDontWarnAgain(false)
      setIsFullAccessModalOpen(true)
      return
    }
    setApprovalMode(mode)
    syncActiveTargetSettings({ approvalMode: mode })
  }

  useEffect(() => {
    submitPromptRef.current = () => {
      void submitPrompt()
    }
  })

  const placeholderText = isStreaming
    ? "Type next message (Enter sends or queues while streaming)..."
    : "Reply or assign next task. Type @ to search files or paste an image"

  return (
    <div className={styles.promptFooter}>
      <div className={styles.promptContainer}>
        {isUnifiedMenuOpen && (
          <MentionPopover
            menuRef={mentionMenuRef}
            files={mentionFiles}
            activeIndex={mentionIndex}
            onHoverIndex={setMentionIndex}
            onSelectFile={(path) => insertMentionPaths([path])}
            onOpenFolder={(path) => {
              setCurrentSubDir(path)
              setMentionIndex(0)
            }}
            onBrowseFiles={() => void handleBrowseFiles()}
          />
        )}
        {activePermission && activeRequestId && sessionKey && (
          <PermissionDock
            permission={activePermission}
            onDeny={() => respondToPermission(sessionKey, activeRequestId, activePermission.id, "deny")}
            onAllow={() => respondToPermission(sessionKey, activeRequestId, activePermission.id, "allow")}
          />
        )}
        {!activePermission && activeQuestion && activeRequestId && sessionKey && (
          <QuestionDock
            key={`${sessionKey}:${activeRequestId}:${activeQuestion.id}`}
            className={styles.permissionDock}
            questions={[activeQuestion]}
            onStop={() => stopGeneration(sessionKey)}
            onAnswer={(questionId, answer) => respondToQuestion(sessionKey, activeRequestId, questionId, answer)}
          />
        )}
        {/* Keep the composer mounted so its draft and image state survive a dock. */}
        <div className={styles.composer} hidden={hasActiveDock}>
          <div className={`${styles.promptCard} ${isDraggingOver ? styles.promptCardDragOver : ""}`}>
            {(isEditorOverflowing || isEditorExpanded) && (
              <div className={styles.expandToggleWrap}>
                <Tooltip content={isEditorExpanded ? "Collapse" : "Expand"} placement="bottom">
                  <button
                    type="button"
                    className={styles.expandToggleBtn}
                    aria-label={isEditorExpanded ? "Collapse editor" : "Expand editor"}
                    onClick={() => setIsEditorExpanded((prev) => !prev)}
                  >
                    {isEditorExpanded ? (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M6.5 2.5v4h-4M9.5 13.5v-4h4M6.5 6.5 2.5 2.5M9.5 9.5l4 4"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.5 6.5M2.5 13.5l4-4"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                </Tooltip>
              </div>
            )}

            {activeQueue.length > 0 && activeSessionId && (
              <MessageQueueList
                items={activeQueue}
                canManageItem={(item) => canManageQueuedPrompt(item)}
                onSendNow={(requestId) => sendQueuedPromptNow(sessionKey, requestId)}
                onEdit={(item) => {
                  const queuedItem = useChatStore.getState().queuedPrompts[sessionKey]?.find(
                    (queued) => queued.requestId === item.requestId,
                  )
                  if (!queuedItem || !canManageQueuedPrompt(queuedItem)) return
                  renderSegmentsToEditor([], queuedItem.prompt)
                  syncStoreFromEditor()
                  deleteQueuedPrompt(sessionKey, item.requestId)
                  requestAnimationFrame(() => {
                    if (editorRef.current) placeCaretAtEnd(editorRef.current)
                  })
                }}
                onDelete={(requestId) => deleteQueuedPrompt(sessionKey, requestId)}
              />
            )}

            <ImagePreviewStrip
              images={pastedImages}
              onPreview={setLightboxImage}
              onRemove={(idx) => updatePastedImages((current) => current.filter((_, i) => i !== idx))}
            />

            {pastedTextChips.length > 0 && (
              <div className={styles.pastedChipsList}>
                {pastedTextChips.map((chip) => (
                  <div key={chip.id} className={styles.pastedTextChip}>
                    <div className={styles.pastedChipIcon} aria-hidden="true">
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                        <path
                          d="M3 5V3.8A.8.8 0 0 1 3.8 3H5m6 0h1.2a.8.8 0 0 1 .8.8V5m0 6v1.2a.8.8 0 0 1-.8.8H11M5 13H3.8a.8.8 0 0 1-.8-.8V11M5.5 6.5h5M5.5 9.5h3.5"
                          stroke="currentColor"
                          strokeWidth="1.3"
                          strokeLinecap="round"
                        />
                      </svg>
                    </div>
                    <div className={styles.pastedChipBody}>
                      <div className={styles.pastedChipTitle} title={chip.title}>
                        {chip.title}
                      </div>
                      <button
                        type="button"
                        className={styles.pastedChipAction}
                        onClick={() => {
                          updatePastedChips((prev) => prev.filter((item) => item.id !== chip.id))
                          const el = editorRef.current
                          if (!el) return
                          const currentText = el.textContent ?? ""
                          const nextNode = document.createTextNode(
                            currentText.length > 0 ? `\n${chip.content}` : chip.content,
                          )
                          el.appendChild(nextNode)
                          syncStoreFromEditor()
                          setIsEditorExpanded(true)
                          requestAnimationFrame(() => {
                            placeCaretAtEnd(el)
                            el.scrollTop = el.scrollHeight
                            measureEditorOverflow()
                          })
                        }}
                      >
                        <span>Show in text field</span>
                        <span aria-hidden="true">›</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      className={styles.pastedChipRemove}
                      aria-label={`Remove ${chip.title}`}
                      title="Remove"
                      onClick={() =>
                        updatePastedChips((prev) => prev.filter((item) => item.id !== chip.id))
                      }
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div
              ref={editorRef}
              className={`${styles.promptEditor} ${
                isEditorExpanded ? styles.promptEditorExpanded : ""
              } ${isEditorOverflowing || isEditorExpanded ? styles.promptEditorWithExpand : ""}`}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Prompt input"
              data-placeholder={placeholderText}
              data-empty={hasEditorContent ? "false" : "true"}
              onInput={() => {
                const el = editorRef.current
                if (!el) return
                normalizeModifiedFileTokens(el, styles.inlineFileName ?? "")
                syncStoreFromEditor()
                refreshMentionFromSelection()
              }}
              onClick={(event) => {
                const targetEl = event.target as HTMLElement | null
                const removeBtn = targetEl?.closest("[data-remove-file-token]")
                if (removeBtn) {
                  event.preventDefault()
                  event.stopPropagation()
                  const token = removeBtn.closest("[data-file-path]")
                  if (token) {
                    token.remove()
                    syncStoreFromEditor()
                    editorRef.current?.focus()
                  }
                  return
                }
                const fileToken = targetEl?.closest<HTMLElement>("[data-file-path]")
                const filePath = fileToken?.getAttribute("data-file-path")
                if (filePath) {
                  event.preventDefault()
                  openLocalFileWithToast(filePath, selectedFolder?.path)
                  return
                }
                refreshMentionFromSelection()
              }}
              onKeyUp={() => refreshMentionFromSelection()}
              onKeyDown={handleEditorKeyDown}
              onCopy={(event) => handleEditorCopyOrCut(event, false)}
              onCut={(event) => handleEditorCopyOrCut(event, true)}
              onPaste={handleEditorPaste}
            />

            <div className={styles.promptToolbar}>
              <div className={styles.toolbarLeftGroup}>
                <div className={styles.attachMenuContainer} ref={attachMenuRef}>
                  <button
                    type="button"
                    className={styles.attachButton}
                    onClick={() => setIsAttachMenuOpen((prev) => !prev)}
                    title="Add files or folders"
                    aria-expanded={isAttachMenuOpen}
                  >
                    <PlusIcon size={13} />
                  </button>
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
                  onSelectModel={(model) => {
                    setSelectedModel(model)
                    syncActiveTargetSettings({ model })
                  }}
                  onSelectEffort={(effort) => {
                    setSelectedEffort(effort)
                    syncActiveTargetSettings({ effort })
                  }}
                />

                {showPauseButton ? (
                  <button
                    type="button"
                    className={`${styles.sendButton} ${styles.pauseButton}`}
                    onClick={() => stopGeneration(sessionKey)}
                    title="Stop generation"
                    aria-label="Stop generation"
                  >
                    <StopSquareIcon size={13} />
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
                    <SendArrowIcon size={13} color="white" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <FolderSelectorMenu
            selectedFolder={selectedFolder}
            recentFolders={recentFolders}
            onSelectFolder={(folder) => {
              selectFolder(folder)
              syncActiveTargetSettings({ folder })
            }}
            onClearFolder={() => {
              clearSelectedFolder()
              syncActiveTargetSettings({ folder: null })
            }}
          />
        </div>
      </div>

      <FullAccessModal
        isOpen={isFullAccessModalOpen}
        dontWarnAgain={dontWarnAgain}
        onDontWarnAgainChange={setDontWarnAgain}
        onCancel={() => setIsFullAccessModalOpen(false)}
        onConfirm={() => {
          if (dontWarnAgain && warningSessionKey) setSkipFullAccessWarning(warningSessionKey, true)
          setApprovalMode("full-access")
          syncActiveTargetSettings({ approvalMode: "full-access" })
          setIsFullAccessModalOpen(false)
        }}
      />

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} fallbackFocusRef={editorRef} />
    </div>
  )
}
