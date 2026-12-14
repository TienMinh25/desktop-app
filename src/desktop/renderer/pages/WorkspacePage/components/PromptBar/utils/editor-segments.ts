import { PROMPT_EDITOR_CONFIG } from "../../../../../constants"
import type { PromptSegment } from "../../../../../stores"

export const CLIPBOARD_SEGMENTS_MIME = PROMPT_EDITOR_CONFIG.CLIPBOARD_SEGMENTS_MIME

export interface InlineFileClassNames {
  tokenClass: string
  iconClass: string
  nameClass: string
  removeClass: string
}

export function isImageFilePath(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(filePath.trim())
}

export function toFileName(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).at(-1) ?? filePath
}

export function toDisplayFilePath(filePath: string, workspacePath?: string | null): string {
  if (!workspacePath) return filePath
  const normalizedFile = filePath.replace(/\\/g, "/")
  const normalizedRoot = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "")
  if (normalizedFile.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)) {
    return normalizedFile.slice(normalizedRoot.length + 1)
  }
  return filePath
}

export function resolveWorkspaceFilePath(filePath: string, baseRoot?: string | null): string {
  if (!baseRoot || /^(?:[a-zA-Z]:[\\/]|\/)/.test(filePath)) return filePath
  const sep = baseRoot.includes("\\") ? "\\" : "/"
  const cleanRoot = baseRoot.replace(/[\\/]+$/, "")
  const cleanFile = filePath.replace(/\//g, sep)
  return `${cleanRoot}${sep}${cleanFile}`
}

export function detectMention(text: string, caret: number): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(before)
  if (!match) return null
  const query = match[1] ?? ""
  const atIndex = before.length - query.length - 1
  return { start: atIndex, end: caret, query }
}

export function serializeEditor(root: HTMLElement, partialSelection = false): PromptSegment[] {
  const segments: PromptSegment[] = []
  const pushText = (text: string) => {
    if (!text) return
    const prev = segments[segments.length - 1]
    if (prev && prev.type === "text") {
      prev.text += text
    } else {
      segments.push({ type: "text", text })
    }
  }

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent ?? "")
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.dataset.markdownTable) {
      segments.push({ type: "table", markdown: el.dataset.markdownTable })
      return
    }
    if (el.dataset.filePath) {
      const fullName = el.dataset.fileName || toFileName(el.dataset.filePath)
      if (partialSelection && (el.textContent ?? "") !== fullName) {
        pushText(el.textContent ?? "")
      } else {
        segments.push({
          type: "file",
          path: el.dataset.filePath,
          name: fullName,
        })
      }
      return
    }
    if (el.tagName === "BR") {
      pushText("\n")
      return
    }
    const isBlock = el !== root && (el.tagName === "DIV" || el.tagName === "P")
    if (isBlock && segments.length > 0) {
      const prev = segments[segments.length - 1]
      if (!prev || prev.type !== "text" || !prev.text.endsWith("\n")) {
        pushText("\n")
      }
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child)
    }
  }

  walk(root)
  return segments
}

export function segmentsToPlainText(segments: readonly PromptSegment[]): string {
  return segments
    .map((s) => (s.type === "text" ? s.text : s.type === "table" ? `\n${s.markdown}\n` : ""))
    .join("")
}

export function segmentsToClipboardText(segments: readonly PromptSegment[]): string {
  return segments
    .map((seg) =>
      seg.type === "file"
        ? `@[${seg.path}]`
        : seg.type === "table"
          ? `\n${seg.markdown}\n`
          : seg.text,
    )
    .join("")
}

export function segmentsToSubmitPrompt(segments: readonly PromptSegment[]): string {
  return segmentsToClipboardText(segments).trim()
}

export function parsePlainTextToSegments(text: string): PromptSegment[] {
  const segments: PromptSegment[] = []
  const pattern = /@\[([^[\]]+)\]/g
  let lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      segments.push({ type: "text", text: text.slice(lastIndex, idx) })
    }
    const filePath = match[1] ?? ""
    if (filePath) {
      segments.push({ type: "file", path: filePath, name: toFileName(filePath) })
    }
    lastIndex = idx + match[0].length
  }
  if (lastIndex < text.length) {
    segments.push({ type: "text", text: text.slice(lastIndex) })
  }
  return segments
}

export function createInlineFileElement(
  path: string,
  name: string,
  classes: InlineFileClassNames,
): HTMLSpanElement {
  const token = document.createElement("span")
  token.dataset.filePath = path
  token.dataset.fileName = name
  token.title = path
  token.className = classes.tokenClass

  const svgNS = "http://www.w3.org/2000/svg"
  const svg = document.createElementNS(svgNS, "svg")
  svg.setAttribute("width", "14")
  svg.setAttribute("height", "14")
  svg.setAttribute("viewBox", "0 0 16 16")
  svg.setAttribute("fill", "none")
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("class", classes.iconClass)

  const path1 = document.createElementNS(svgNS, "path")
  path1.setAttribute("d", "M4.5 2.2h4.7L12.5 5.5v8.3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z")
  path1.setAttribute("stroke", "currentColor")
  path1.setAttribute("stroke-width", "1.3")
  path1.setAttribute("stroke-linejoin", "round")

  const path2 = document.createElementNS(svgNS, "path")
  path2.setAttribute("d", "M9 2.2v3.5h3.5")
  path2.setAttribute("stroke", "currentColor")
  path2.setAttribute("stroke-width", "1.3")
  path2.setAttribute("stroke-linejoin", "round")

  svg.appendChild(path1)
  svg.appendChild(path2)

  const label = document.createElement("span")
  label.className = classes.nameClass
  label.textContent = name

  const removeBtn = document.createElement("button")
  removeBtn.type = "button"
  removeBtn.contentEditable = "false"
  removeBtn.dataset.removeFileToken = "true"
  removeBtn.className = classes.removeClass
  removeBtn.setAttribute("aria-label", `Remove ${name}`)
  removeBtn.title = "Remove file"

  token.appendChild(svg)
  token.appendChild(label)
  token.appendChild(removeBtn)
  return token
}

export function insertSegmentsAtSelection(
  editor: HTMLElement,
  segments: readonly PromptSegment[],
  classes: InlineFileClassNames,
) {
  const selection = window.getSelection()
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : document.createRange()
  if (!selection || selection.rangeCount === 0 || !editor.contains(range.commonAncestorContainer)) {
    range.selectNodeContents(editor)
    range.collapse(false)
  } else {
    range.deleteContents()
  }
  let lastNode: Node | null = null
  for (const seg of segments) {
    const node =
      seg.type === "file"
        ? createInlineFileElement(seg.path, seg.name, classes)
        : document.createTextNode(seg.type === "text" ? seg.text : seg.markdown)
    range.insertNode(node)
    range.setStartAfter(node)
    lastNode = node
  }
  if (selection && lastNode) {
    const nextRange = document.createRange()
    nextRange.setStartAfter(lastNode)
    nextRange.collapse(true)
    selection.removeAllRanges()
    selection.addRange(nextRange)
  }
}

export function normalizeModifiedFileTokens(editor: HTMLElement, inlineFileNameClass: string) {
  const selection = window.getSelection()
  const tokens = Array.from(editor.querySelectorAll<HTMLElement>("[data-file-path]"))
  for (const token of tokens) {
    const fullName = token.dataset.fileName ?? ""
    const currentText = token.textContent ?? ""
    if (currentText === fullName) continue

    if (currentText.startsWith(fullName) && currentText.length > fullName.length) {
      const extra = currentText.slice(fullName.length)
      const nameEl = inlineFileNameClass ? token.querySelector(`.${inlineFileNameClass}`) : null
      if (nameEl) nameEl.textContent = fullName
      const extraNode = document.createTextNode(extra)
      token.parentNode?.insertBefore(extraNode, token.nextSibling)
      if (selection) {
        const nextRange = document.createRange()
        nextRange.setStart(extraNode, extra.length)
        nextRange.collapse(true)
        selection.removeAllRanges()
        selection.addRange(nextRange)
      }
      continue
    }

    const plainNode = document.createTextNode(currentText)
    const wasFocusedInside = Boolean(
      selection && selection.rangeCount > 0 && token.contains(selection.anchorNode),
    )
    const caretOffset = wasFocusedInside ? (selection?.anchorOffset ?? currentText.length) : 0
    token.replaceWith(plainNode)
    if (wasFocusedInside && selection) {
      const nextRange = document.createRange()
      nextRange.setStart(plainNode, Math.min(caretOffset, plainNode.length))
      nextRange.collapse(true)
      selection.removeAllRanges()
      selection.addRange(nextRange)
    }
  }
}

export function placeCaretAtEnd(el: HTMLElement) {
  el.focus()
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
}
