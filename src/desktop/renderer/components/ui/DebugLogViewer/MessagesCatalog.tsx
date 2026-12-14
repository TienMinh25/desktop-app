import { useEffect, useRef, useState } from "react"
import { DEBUG_LOG_CONFIG, DESKTOP_MESSAGE_CATALOG } from "../../../constants"
import styles from "./DebugLogViewer.module.scss"

/** Searchable catalog of all user-facing messages defined in desktop-app constants. */
export function MessagesCatalog({ searchQuery }: { searchQuery: string }) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const items = normalizedQuery
    ? DESKTOP_MESSAGE_CATALOG.filter(
        (item) =>
          item.category.toLowerCase().includes(normalizedQuery) ||
          item.key.toLowerCase().includes(normalizedQuery) ||
          item.text.toLowerCase().includes(normalizedQuery) ||
          item.where.toLowerCase().includes(normalizedQuery) ||
          item.description.toLowerCase().includes(normalizedQuery),
      )
    : DESKTOP_MESSAGE_CATALOG

  if (items.length === 0) {
    return <div className={styles.emptyState}>No messages match &quot;{searchQuery.trim()}&quot;.</div>
  }

  const copyValue = (id: string, value: string) => {
    void navigator.clipboard?.writeText(value)
    setCopiedId(id)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedId(null), DEBUG_LOG_CONFIG.COPY_FEEDBACK_MS)
  }

  return (
    <div className={styles.messagesCatalog}>
      <div className={styles.messagesHeaderNote}>
        Tất cả message của Desktop App được gom tại{" "}
        <code>src/desktop/renderer/constants/messages.ts</code> (<code>DESKTOP_MESSAGES</code>).
        Bấm vào key để copy key, hoặc bấm <strong>Copy</strong> để copy nội dung message.
      </div>
      {items.map((item) => {
        const isKeyCopied = copiedId === `key:${item.key}`
        const isTextCopied = copiedId === `text:${item.key}`
        return (
          <div key={item.key} className={styles.messageRowCard}>
            <div className={styles.messageRowTop}>
              <span className={styles.messageCategoryBadge}>{item.category}</span>
              <button
                type="button"
                className={styles.messageKeyBtn}
                onClick={() => copyValue(`key:${item.key}`, `DESKTOP_MESSAGES.${item.key}`)}
                title="Click to copy DESKTOP_MESSAGES key"
              >
                {isKeyCopied ? "Copied!" : `DESKTOP_MESSAGES.${item.key}`}
              </button>
              <span className={styles.messageWhere}>{item.where}</span>
            </div>
            <div className={styles.messageTextRow}>
              <div className={styles.messageText}>{item.text}</div>
              <button
                type="button"
                className={`${styles.metaToggleBtn} ${styles.btnCopy}`}
                onClick={() => copyValue(`text:${item.key}`, item.text)}
                title="Copy message text"
              >
                {isTextCopied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className={styles.messageDesc}>{item.description}</div>
          </div>
        )
      })}
    </div>
  )
}
