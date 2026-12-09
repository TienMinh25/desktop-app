import { useEffect } from "react"

interface UsePermissionShortcutsOptions {
  activePermissionId: string | null
  activeRequestId: string | null
  sessionKey: string
  hasMentionMenu: boolean
  editorRef: React.RefObject<HTMLDivElement | null>
  onDecision: (sessionId: string, requestId: string, permissionId: string, decision: "allow" | "deny") => void
}

export function usePermissionShortcuts({
  activePermissionId,
  activeRequestId,
  sessionKey,
  hasMentionMenu,
  editorRef,
  onDecision,
}: UsePermissionShortcutsOptions) {
  useEffect(() => {
    if (!activePermissionId || !activeRequestId || !sessionKey) return
    if (document.activeElement === editorRef.current) {
      editorRef.current?.blur()
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return
        if (hasMentionMenu) return
        event.preventDefault()
        onDecision(sessionKey, activeRequestId, activePermissionId, "deny")
      } else if (
        event.key === "Enter" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        event.keyCode !== 229 &&
        !event.repeat &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !hasMentionMenu
      ) {
        const focusedElement = document.activeElement
        const tag = focusedElement?.tagName
        if (
          focusedElement &&
          focusedElement !== editorRef.current &&
          (tag === "BUTTON" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT")
        ) {
          return
        }
        event.preventDefault()
        onDecision(sessionKey, activeRequestId, activePermissionId, "allow")
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activePermissionId, activeRequestId, sessionKey, hasMentionMenu, editorRef, onDecision])
}
