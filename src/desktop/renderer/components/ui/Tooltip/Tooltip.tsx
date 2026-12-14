import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import styles from "./Tooltip.module.scss"

interface TooltipProps {
  content?: string | null
  placement?: "top" | "bottom"
  children: ReactNode
}

const VIEWPORT_MARGIN = 10
const GAP = 6

/** Project-standard portal tooltip that auto-clamps inside the viewport without clipping. */
export function Tooltip({ content, placement = "top", children }: TooltipProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  const updatePosition = useCallback(() => {
    const host = hostRef.current
    const bubble = bubbleRef.current
    if (!host || !bubble) return

    const rect = host.getBoundingClientRect()
    const bRect = bubble.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight

    let top =
      placement === "bottom"
        ? rect.bottom + GAP
        : rect.top - bRect.height - GAP

    if (placement === "top" && top < VIEWPORT_MARGIN) {
      top = rect.bottom + GAP
    } else if (placement === "bottom" && top + bRect.height > vh - VIEWPORT_MARGIN) {
      top = rect.top - bRect.height - GAP
    }
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - bRect.height - VIEWPORT_MARGIN, top))

    let left = rect.left + rect.width / 2 - bRect.width / 2
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - bRect.width - VIEWPORT_MARGIN, left))

    setCoords({ top, left })
  }, [placement])

  useLayoutEffect(() => {
    if (!visible) return
    updatePosition()
  }, [content, updatePosition, visible])

  useEffect(() => {
    if (!visible) return
    const onScrollOrResize = () => updatePosition()
    window.addEventListener("scroll", onScrollOrResize, true)
    window.addEventListener("resize", onScrollOrResize)
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true)
      window.removeEventListener("resize", onScrollOrResize)
    }
  }, [updatePosition, visible])

  if (!content) return <>{children}</>

  return (
    <>
      <span
        ref={hostRef}
        className={styles.tooltipHost}
        onMouseEnter={() => setVisible(true)}
        onMouseLeave={() => {
          setVisible(false)
          setCoords(null)
        }}
        onFocus={(event) => {
          if (event.target.matches(":focus-visible")) setVisible(true)
        }}
        onBlur={() => {
          setVisible(false)
          setCoords(null)
        }}
      >
        {children}
      </span>
      {visible &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={bubbleRef}
            role="tooltip"
            className={styles.tooltipBubble}
            style={{
              top: coords ? `${coords.top}px` : "-9999px",
              left: coords ? `${coords.left}px` : "-9999px",
              opacity: coords ? 1 : 0,
            }}
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  )
}
