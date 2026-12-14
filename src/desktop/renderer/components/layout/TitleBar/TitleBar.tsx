import { useEffect, useState } from "react"
import {
  MacCloseIcon,
  MacMaximizeIcon,
  MacMinimizeIcon,
  SidebarToggleIcon,
  WinCloseIcon,
  WinMaximizeIcon,
  WinMinimizeIcon,
  WinRestoreIcon,
} from "../../../assets/icons"
import { APP_CONFIG } from "../../../constants"
import { useLayoutStore, useThemeStore } from "../../../stores"
import styles from "./TitleBar.module.scss"

interface TitleBarProps {
  title?: string
}

export function TitleBar({ title = APP_CONFIG.APP_TITLE }: TitleBarProps) {
  const theme = useThemeStore((state) => state.theme)
  const isSidebarCollapsed = useLayoutStore((state) => state.isSidebarCollapsed)
  const toggleSidebar = useLayoutStore((state) => state.actions.toggleSidebar)
  const [isMaximized, setIsMaximized] = useState(false)
  const isLight = theme === "light"

  useEffect(() => {
    let active = true
    const syncMaximized = () => {
      void window.desktop?.isWindowMaximized?.().then((maximized) => {
        if (active) setIsMaximized(maximized)
      })
    }
    syncMaximized()
    const unsubscribe = window.desktop?.subscribeWindowMaximized?.((maximized) => {
      setIsMaximized(maximized)
    })
    let rafId = 0
    const handleResize = () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(syncMaximized)
    }
    window.addEventListener("resize", handleResize)
    return () => {
      active = false
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener("resize", handleResize)
      unsubscribe?.()
    }
  }, [])
  const isMac =
    (window.desktop?.platform ?? "") === "darwin" ||
    (typeof navigator !== "undefined" &&
      (/Mac|iPhone|iPod|iPad/i.test(navigator.userAgent) ||
        navigator.platform?.toUpperCase().includes("MAC")))

  const macControls = (
    <div className={styles.macTrafficLights} aria-label="Window controls">
      <button
        className={`${styles.macDot} ${styles.macDotClose}`}
        type="button"
        title="Close"
        aria-label="Close"
        onClick={() => window.desktop?.closeWindow()}
      >
        <MacCloseIcon className={styles.macDotIcon} />
      </button>
      <button
        className={`${styles.macDot} ${styles.macDotMinimize}`}
        type="button"
        title="Minimize"
        aria-label="Minimize"
        onClick={() => window.desktop?.minimizeWindow()}
      >
        <MacMinimizeIcon className={styles.macDotIcon} />
      </button>
      <button
        className={`${styles.macDot} ${styles.macDotMaximize}`}
        type="button"
        title="Toggle Full Screen"
        aria-label="Toggle Full Screen"
        onClick={() => window.desktop?.maximizeWindow()}
      >
        <MacMaximizeIcon className={styles.macDotIcon} />
      </button>
    </div>
  )

  const winControls = (
    <div className={styles.windowControls} aria-label="Window controls">
      <button
        className={styles.windowControl}
        type="button"
        title="Minimize"
        aria-label="Minimize"
        onClick={() => window.desktop?.minimizeWindow()}
      >
        <WinMinimizeIcon />
      </button>
      <button
        className={styles.windowControl}
        type="button"
        title={isMaximized ? "Restore" : "Maximize"}
        aria-label={isMaximized ? "Restore" : "Maximize"}
        onClick={() => window.desktop?.maximizeWindow()}
      >
        {isMaximized ? <WinRestoreIcon /> : <WinMaximizeIcon />}
      </button>
      <button
        className={`${styles.windowControl} ${styles.close}`}
        type="button"
        title="Close"
        aria-label="Close"
        onClick={() => window.desktop?.closeWindow()}
      >
        <WinCloseIcon />
      </button>
    </div>
  )

  const sidebarToggleBtn = (
    <button
      type="button"
      className={styles.sidebarToggleBtn}
      onClick={toggleSidebar}
      aria-label={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-pressed={!isSidebarCollapsed}
      title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
    >
      <SidebarToggleIcon />
    </button>
  )

  return (
    <header className={`${styles.osBar} ${isMac ? styles.macBar : styles.winBar} ${isLight ? styles.lightBar : ""}`}>
      {isMac ? (
        <>
          {macControls}
          {sidebarToggleBtn}
        </>
      ) : (
        sidebarToggleBtn
      )}

      <span className={styles.osBarTitle}>{title}</span>

      {isMac ? null : winControls}
    </header>
  )
}
