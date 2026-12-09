import { useEffect, useRef, useState } from "react"
import {
  HomeIcon,
  LogoutIcon,
  MoonIcon,
  PlugIcon,
  SunIcon,
  UpdateCircleIcon,
} from "../../../assets/icons"
import { APP_CONFIG, DESKTOP_MESSAGES } from "../../../constants"
import { useClickOutside } from "../../../hooks/useClickOutside"
import { toast, useAuthStore, useCustomizeStore, useThemeStore, type Theme } from "../../../stores"
import styles from "./NavRail.module.scss"

interface NavRailProps {
  role?: string
}

export function NavRail({ role = "Project Member" }: NavRailProps) {
  const isCustomizeOpen = useCustomizeStore((state) => state.isOpen)
  const initialTab = useCustomizeStore((state) => state.initialTab)
  const { openCustomize, closeCustomize } = useCustomizeStore((state) => state.actions)

  const username = useAuthStore((state) => state.authState?.username ?? "")
  const { openSignOutConfirm } = useAuthStore((state) => state.actions)

  const theme = useThemeStore((state) => state.theme)
  const { setTheme } = useThemeStore((state) => state.actions)

  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false)
  const [updatePercent, setUpdatePercent] = useState<number>(32)
  const [updateStatusText, setUpdateStatusText] = useState("Preparing...")
  const userMenuRef = useRef<HTMLDivElement>(null)

  useClickOutside(userMenuRef, () => setIsUserMenuOpen(false))

  useEffect(() => {
    if (!isUserMenuOpen && !isUpdateModalOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsUserMenuOpen(false)
        setIsUpdateModalOpen(false)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isUserMenuOpen, isUpdateModalOpen])

  useEffect(() => {
    if (!window.desktop?.subscribeUpdaterStatus) return
    return window.desktop.subscribeUpdaterStatus((state) => {
      if (state.status === "checking") {
        setUpdateStatusText("Preparing...")
        setUpdatePercent(25)
      } else if (state.status === "downloading") {
        const pct = typeof state.percent === "number" ? Math.max(5, Math.min(100, Math.round(state.percent))) : 55
        setUpdatePercent(pct)
        setUpdateStatusText(`Downloading... ${pct}%`)
      } else if (state.status === "downloaded") {
        setUpdatePercent(100)
        setUpdateStatusText("Restarting...")
      }
    })
  }, [])

  const initials = (username || "CU").slice(0, 2).toUpperCase()

  const handleSetTheme = (nextTheme: Theme) => {
    setTheme(nextTheme)
    toast.info(DESKTOP_MESSAGES.GENERAL.THEME_ENABLED(nextTheme))
  }

  const handleOpenUpdateModal = () => {
    setUpdatePercent(32)
    setUpdateStatusText("Preparing...")
    setIsUpdateModalOpen(true)
    void window.desktop?.checkForUpdates?.().catch(() => {})
  }

  return (
    <>
      <nav className={styles.navRail} aria-label="Primary navigation">
        <div className={styles.navGroup}>
          <button
            type="button"
            className={`${styles.railButton} ${!isCustomizeOpen ? styles.active : ""}`}
            onClick={() => closeCustomize()}
            aria-label="Projects"
            aria-current={!isCustomizeOpen ? "page" : undefined}
            data-tooltip="Projects"
          >
            <HomeIcon filled={!isCustomizeOpen} />
          </button>

          <button
            type="button"
            className={`${styles.railButton} ${isCustomizeOpen ? styles.active : ""}`}
            onClick={() => openCustomize(initialTab)}
            aria-label="Customize"
            aria-current={isCustomizeOpen ? "page" : undefined}
            data-tooltip="Customize"
          >
            <PlugIcon />
          </button>
        </div>

        <div className={styles.navGroup}>
          <button
            type="button"
            className={styles.railButton}
            onClick={handleOpenUpdateModal}
            aria-label="Update"
            data-tooltip="Update"
          >
            <UpdateCircleIcon />
          </button>

          <div className={styles.userMenuWrap} ref={userMenuRef}>
            <button
              type="button"
              className={`${styles.avatarButton} ${isUserMenuOpen ? styles.avatarOpen : ""}`}
              onClick={() => setIsUserMenuOpen((prev) => !prev)}
              aria-label="User menu"
              aria-expanded={isUserMenuOpen}
              aria-haspopup="menu"
            >
              {initials}
            </button>

            {isUserMenuOpen && (
              <div className={styles.userPopup} role="menu" aria-label="User menu">
                <div className={styles.popupProfile}>
                  <div className={styles.popupAvatar}>{initials}</div>
                  <div className={styles.popupMeta}>
                    <div className={styles.popupUsername}>{username || "CMC User"}</div>
                    <div className={styles.popupRole}>{role}</div>
                  </div>
                </div>

                <div className={styles.popupDivider} />

                <div className={styles.popupThemeRow}>
                  <span className={styles.popupLabel}>Theme</span>
                  <div className={styles.themeSegmented} role="group" aria-label="Theme">
                    <button
                      type="button"
                      className={`${styles.themeOption} ${theme === "light" ? styles.themeOptionActive : ""}`}
                      onClick={() => handleSetTheme("light")}
                      aria-pressed={theme === "light"}
                    >
                      <SunIcon />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.themeOption} ${theme === "dark" ? styles.themeOptionActive : ""}`}
                      onClick={() => handleSetTheme("dark")}
                      aria-pressed={theme === "dark"}
                    >
                      <MoonIcon />
                      <span>Dark</span>
                    </button>
                  </div>
                </div>

                <div className={styles.popupDivider} />

                <button
                  type="button"
                  role="menuitem"
                  className={styles.popupLogoutBtn}
                  onClick={() => {
                    setIsUserMenuOpen(false)
                    openSignOutConfirm()
                  }}
                >
                  <LogoutIcon />
                  <span>Log out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>

      {isUpdateModalOpen && (
        <div
          className={styles.updateModalBackdrop}
          onClick={() => setIsUpdateModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="installingUpdateTitle"
        >
          <div className={styles.updateModalCard} onClick={(event) => event.stopPropagation()}>
            <h2 id="installingUpdateTitle" className={styles.updateModalTitle}>
              Installing update
            </h2>
            <p className={styles.updateModalSubtitle}>
              {APP_CONFIG.APP_TITLE} will restart when installation finishes.
            </p>
            <div className={styles.updateProgressRow}>
              <div className={styles.updateProgressTrack}>
                <div
                  className={styles.updateProgressFill}
                  style={{ width: `${updatePercent}%` }}
                />
              </div>
              <span className={styles.updateProgressText}>{updateStatusText}</span>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
