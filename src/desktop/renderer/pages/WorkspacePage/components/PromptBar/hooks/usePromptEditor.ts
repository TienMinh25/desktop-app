import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import { DESKTOP_MESSAGES, PROMPT_EDITOR_CONFIG } from "../../../../../constants"
import { toast, type PromptSegment } from "../../../../../stores"
import type { WorkspaceFileOption } from "../components/MentionPopover"
import {
  CLIPBOARD_SEGMENTS_MIME,
  createInlineFileElement,
  detectMention,
  insertSegmentsAtSelection,
  isImageFilePath,
  parsePlainTextToSegments,
  resolveWorkspaceFilePath,
  segmentsToClipboardText,
  serializeEditor,
  toDisplayFilePath,
  toFileName,
  type InlineFileClassNames,
} from "../utils/editor-segments"
import {
  createInlineTableElement,
  extractPastedTable,
  isLongPlainText,
} from "../utils/table-paste"

export interface MentionRange {
  start: number
  end: number
  query: string
}

interface UsePromptEditorOptions {
  editorRef: React.RefObject<HTMLDivElement | null>
  hasActiveDock: boolean
  selectedFolderPath?: string
  inlineFileClasses: InlineFileClassNames
  tableWrapClass: string
  syncStoreFromEditor: () => void
  enqueueImageFiles: (files: File[]) => void
  onLongTextPaste: (content: string) => void
  onTablePaste: () => void
  onSubmit: () => void
}

/**
 * Manages the contentEditable prompt editor's @mention popover, attach menu,
 * file token insertion, clipboard copy/cut/paste, and keyboard navigation.
 */
export function usePromptEditor({
  editorRef,
  hasActiveDock,
  selectedFolderPath,
  inlineFileClasses,
  tableWrapClass,
  syncStoreFromEditor,
  enqueueImageFiles,
  onLongTextPaste,
  onTablePaste,
  onSubmit,
}: UsePromptEditorOptions) {
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false)
  const [mentionRange, setMentionRange] = useState<MentionRange | null>(null)
  const [mentionFiles, setMentionFiles] = useState<WorkspaceFileOption[]>([])
  const [mentionIndex, setMentionIndex] = useState(0)
  const [currentSubDir, setCurrentSubDir] = useState("")
  const [homeFolderPath, setHomeFolderPath] = useState("")

  const attachMenuRef = useRef<HTMLDivElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const mentionNodeRef = useRef<Text | null>(null)

  const isUnifiedMenuOpen = !hasActiveDock && (isAttachMenuOpen || Boolean(mentionRange))

  useEffect(() => {
    let active = true
    void window.desktop
      ?.getHomeFolder?.()
      .then((info) => {
        if (active && info?.path) setHomeFolderPath(info.path)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!isUnifiedMenuOpen) return
    const selectedEl = mentionMenuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    selectedEl?.scrollIntoView({ block: "nearest" })
  }, [isUnifiedMenuOpen, mentionIndex, mentionFiles.length])

  useEffect(() => {
    if (!isUnifiedMenuOpen) return
    const handlePointerDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (attachMenuRef.current?.contains(target) || mentionMenuRef.current?.contains(target)) return
      setIsAttachMenuOpen(false)
      setMentionRange(null)
    }
    document.addEventListener("mousedown", handlePointerDown)
    return () => document.removeEventListener("mousedown", handlePointerDown)
  }, [isUnifiedMenuOpen])

  useEffect(() => {
    if (!isUnifiedMenuOpen) {
      setMentionFiles([])
      setCurrentSubDir("")
      return
    }
    let cancelled = false
    const query = mentionRange?.query ?? ""
    if (query) setCurrentSubDir("")
    const workspacePath = selectedFolderPath ?? ""
    const timer = window.setTimeout(() => {
      const request = query
        ? window.desktop?.searchWorkspaceFiles?.(workspacePath, query)
        : window.desktop?.listWorkspaceEntries?.(workspacePath, currentSubDir)
      void request
        ?.then((files) => {
          if (cancelled) return
          setMentionFiles(files ?? [])
          setMentionIndex(0)
        })
        .catch(() => {
          if (!cancelled) setMentionFiles([])
        })
    }, PROMPT_EDITOR_CONFIG.MENTION_SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [isUnifiedMenuOpen, mentionRange?.query, selectedFolderPath, currentSubDir])

  const refreshMentionFromSelection = () => {
    const el = editorRef.current
    const selection = window.getSelection()
    if (!el || !selection || !selection.isCollapsed || selection.rangeCount === 0) {
      mentionNodeRef.current = null
      setMentionRange(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!el.contains(range.startContainer) || range.startContainer.nodeType !== Node.TEXT_NODE) {
      mentionNodeRef.current = null
      setMentionRange(null)
      return
    }
    const textNode = range.startContainer as Text
    const detected = detectMention(textNode.textContent ?? "", range.startOffset)
    mentionNodeRef.current = detected ? textNode : null
    setMentionRange(detected)
  }

  const insertMentionPaths = (paths: string[]) => {
    const el = editorRef.current
    if (paths.length === 0 || !el) return
    const selection = window.getSelection()
    const range = document.createRange()

    const imagePaths = paths.filter(isImageFilePath)
    const filePaths = paths.filter((p) => !isImageFilePath(p))

    const mentionNode = mentionNodeRef.current
    if (mentionRange && mentionNode && el.contains(mentionNode)) {
      const content = mentionNode.textContent ?? ""
      const before = content.slice(0, mentionRange.start)
      const after = content.slice(mentionRange.end)
      mentionNode.textContent = before
      range.setStart(mentionNode, before.length)
      range.collapse(true)
      if (after) {
        mentionNode.parentNode?.insertBefore(document.createTextNode(after), mentionNode.nextSibling)
      }
    } else if (selection && selection.rangeCount > 0 && el.contains(selection.anchorNode)) {
      const current = selection.getRangeAt(0)
      range.setStart(current.startContainer, current.startOffset)
      range.collapse(true)
    } else {
      range.selectNodeContents(el)
      range.collapse(false)
    }

    let lastNode: Node | null = null
    const baseRoot = selectedFolderPath || homeFolderPath
    for (const p of filePaths) {
      const resolvedPath = resolveWorkspaceFilePath(p, baseRoot)
      const token = createInlineFileElement(resolvedPath, toFileName(resolvedPath), inlineFileClasses)
      range.insertNode(token)
      range.setStartAfter(token)
      const space = document.createTextNode(" ")
      range.insertNode(space)
      range.setStartAfter(space)
      lastNode = space
    }

    el.focus()
    if (selection && lastNode) {
      const nextRange = document.createRange()
      nextRange.setStartAfter(lastNode)
      nextRange.collapse(true)
      selection.removeAllRanges()
      selection.addRange(nextRange)
    }

    setMentionRange(null)
    setIsAttachMenuOpen(false)
    syncStoreFromEditor()

    if (imagePaths.length > 0) {
      void Promise.all(
        imagePaths.map(async (p) => {
          const loaded = await window.desktop?.readImageFile?.(p, selectedFolderPath)
          if (!loaded) return null
          const res = await fetch(loaded.dataUrl)
          return new File([await res.blob()], loaded.name, { type: loaded.mimeType })
        }),
      )
        .then((files) => {
          const valid = files.filter((f): f is File => Boolean(f))
          if (valid.length > 0) enqueueImageFiles(valid)
        })
        .catch(() => {
          toast.error(DESKTOP_MESSAGES.FILES.IMAGE_LOAD_FAILED)
        })
    }
  }

  const handleBrowseFiles = async () => {
    setIsAttachMenuOpen(false)
    setMentionRange(null)
    try {
      const filePaths = await window.desktop?.selectFiles?.()
      if (!filePaths || filePaths.length === 0) return
      insertMentionPaths(filePaths.map((filePath) => toDisplayFilePath(filePath, selectedFolderPath)))
    } catch {
      toast.error(DESKTOP_MESSAGES.FILES.FILE_BROWSER_FAILED)
    }
  }

  const handleEditorCopyOrCut = (event: ClipboardEvent<HTMLDivElement>, isCut: boolean) => {
    const el = editorRef.current
    const selection = window.getSelection()
    if (!el || !selection || selection.isCollapsed || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!el.contains(range.commonAncestorContainer)) return

    const container = document.createElement("div")
    container.appendChild(range.cloneContents())
    const segments = serializeEditor(container, true)
    if (segments.length === 0) return

    event.preventDefault()
    event.clipboardData?.setData("text/plain", segmentsToClipboardText(segments))
    if (segments.some((seg) => seg.type === "file")) {
      event.clipboardData?.setData(CLIPBOARD_SEGMENTS_MIME, JSON.stringify(segments))
    }

    if (isCut) {
      range.deleteContents()
      syncStoreFromEditor()
      refreshMentionFromSelection()
    }
  }

  const handleEditorPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const el = editorRef.current
    const html = event.clipboardData?.getData("text/html") ?? ""
    const plainText = event.clipboardData?.getData("text/plain") ?? ""

    // Check for Excel/CSV/TSV table BEFORE image items (Excel puts both image & HTML/TSV on clipboard)
    const tableRows = extractPastedTable(html, plainText)
    if (tableRows && el) {
      event.preventDefault()
      const tableNode = createInlineTableElement(tableRows, tableWrapClass)
      const selection = window.getSelection()
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : document.createRange()
      if (!selection || selection.rangeCount === 0 || !el.contains(range.commonAncestorContainer)) {
        range.selectNodeContents(el)
        range.collapse(false)
      } else {
        range.deleteContents()
      }
      range.insertNode(tableNode)
      const trailingBreak = document.createTextNode("\n")
      range.setStartAfter(tableNode)
      range.insertNode(trailingBreak)
      if (selection) {
        const nextRange = document.createRange()
        nextRange.setStartAfter(trailingBreak)
        nextRange.collapse(true)
        selection.removeAllRanges()
        selection.addRange(nextRange)
      }
      syncStoreFromEditor()
      onTablePaste()
      return
    }

    const imageFiles = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))

    if (imageFiles.length > 0) {
      event.preventDefault()
      enqueueImageFiles(imageFiles)
      return
    }

    if (!el) return
    const serialized = event.clipboardData?.getData(CLIPBOARD_SEGMENTS_MIME)
    if (serialized) {
      try {
        const parsed = JSON.parse(serialized) as PromptSegment[]
        if (Array.isArray(parsed) && parsed.length > 0) {
          event.preventDefault()
          insertSegmentsAtSelection(el, parsed, inlineFileClasses)
          syncStoreFromEditor()
          return
        }
      } catch {
        // Fall back to plain text paste
      }
    }

    if (plainText) {
      event.preventDefault()
      const parsedSegments = parsePlainTextToSegments(plainText)
      if (parsedSegments.some((s) => s.type === "file")) {
        insertSegmentsAtSelection(el, parsedSegments, inlineFileClasses)
        syncStoreFromEditor()
        return
      }
      if (isLongPlainText(plainText)) {
        onLongTextPaste(plainText)
        return
      }
      document.execCommand("insertText", false, plainText)
      syncStoreFromEditor()
    }
  }

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
    if (isUnifiedMenuOpen) {
      if (event.key === "Escape") {
        event.preventDefault()
        setMentionRange(null)
        setIsAttachMenuOpen(false)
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
          if (chosen) {
            if (chosen.kind === "folder") {
              setCurrentSubDir(chosen.path)
              setMentionIndex(0)
            } else {
              insertMentionPaths([chosen.path])
            }
          }
          return
        }
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      onSubmit()
    }
  }

  return {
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
  }
}
