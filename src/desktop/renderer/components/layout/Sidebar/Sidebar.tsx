import { useRef, useState, type PointerEvent, type ReactNode } from "react"
import { SIDEBAR_LAYOUT } from "../../../constants"
import styles from "./Sidebar.module.scss"

interface SidebarProps {
  isCollapsed?: boolean
  children: ReactNode
}

export function Sidebar({ isCollapsed = false, children }: SidebarProps) {
  const sidebarRef = useRef<HTMLElement>(null)
  const [sidebarWidth, setSidebarWidth] = useState<number>(SIDEBAR_LAYOUT.DEFAULT_WIDTH)
  const [isResizing, setIsResizing] = useState(false)

  const handleResizePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (isCollapsed) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setIsResizing(true)
  }

  const handleResizePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isResizing) return
    const leftOffset = sidebarRef.current?.getBoundingClientRect().left ?? 0
    const clampedWidth = Math.min(
      SIDEBAR_LAYOUT.MAX_WIDTH,
      Math.max(SIDEBAR_LAYOUT.MIN_WIDTH, event.clientX - leftOffset),
    )
    setSidebarWidth(clampedWidth)
  }

  const handleResizePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!isResizing) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setIsResizing(false)
  }

  return (
    <aside
      ref={sidebarRef}
      className={`${styles.sidebar} ${isCollapsed ? styles.collapsed : ""} ${isResizing ? styles.resizing : ""}`}
      style={{ width: isCollapsed ? "0px" : `${sidebarWidth}px` }}
      aria-hidden={isCollapsed}
    >
      <div className={styles.sidebarBody}>{children}</div>
      {!isCollapsed && (
        <div
          className={`${styles.resizeHandle} ${isResizing ? styles.isResizing : ""}`}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerEnd}
          onPointerCancel={handleResizePointerEnd}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        />
      )}
    </aside>
  )
}
