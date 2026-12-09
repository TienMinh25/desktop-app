import { useEffect, useRef, useState, type ComponentType } from "react"
import * as Icons from "../../../assets/icons"
import type { IconProps } from "../../../assets/icons"
import { DEBUG_LOG_CONFIG } from "../../../constants"
import styles from "./DebugLogViewer.module.scss"

type IconEntry = {
  name: string
  Component: ComponentType<IconProps>
}

export const ICON_CATALOG: ReadonlyArray<IconEntry> = Object.entries(Icons)
  .flatMap(([name, Component]) =>
    typeof Component === "function"
      ? [{ name, Component: Component as ComponentType<IconProps> }]
      : [],
  )
  .sort((a, b) => a.name.localeCompare(b.name))

/** Grid gallery of all centralized icon components from `assets/icons` with click-to-copy. */
export function IconsGallery({ searchQuery }: { searchQuery: string }) {
  const [copiedName, setCopiedName] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const items = normalizedQuery
    ? ICON_CATALOG.filter((item) => item.name.toLowerCase().includes(normalizedQuery))
    : ICON_CATALOG

  if (items.length === 0) {
    return <div className={styles.emptyState}>No icons match &quot;{searchQuery.trim()}&quot;.</div>
  }

  const handleCopyName = (name: string) => {
    void navigator.clipboard?.writeText(`<${name} />`)
    setCopiedName(name)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedName(null), DEBUG_LOG_CONFIG.COPY_FEEDBACK_MS)
  }

  return (
    <div className={styles.iconsGrid}>
      {items.map(({ name, Component }) => {
        const isCopied = copiedName === name
        return (
          <button
            key={name}
            type="button"
            className={`${styles.iconCard} ${isCopied ? styles.iconCardCopied : ""}`}
            onClick={() => handleCopyName(name)}
            title={`Click to copy <${name} />`}
          >
            <div className={styles.iconPreview}>
              <Component size={22} />
            </div>
            <span className={styles.iconName}>{isCopied ? "Copied!" : name}</span>
          </button>
        )
      })}
    </div>
  )
}
