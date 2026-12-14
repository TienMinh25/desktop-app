import { useCallback, useEffect, useRef, useState } from "react"
import {
  HomeIcon,
  LogoutIcon,
  MoonIcon,
  PlugIcon,
  SunIcon,
  UpdateCircleIcon,
} from "../../../assets/icons"
import { DESKTOP_MESSAGES } from "../../../constants"
import { useClickOutside } from "../../../hooks/useClickOutside"
import { toast, useAuthStore, useCustomizeStore, useThemeStore, type Theme } from "../../../stores"
import { getAppEnvironment, getAppVersion } from "../../../stores/create-store"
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
  const [isClosingUpdateModal, setIsClosingUpdateModal] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const [isReadyToRestart, setIsReadyToRestart] = useState(false)
  const [availableVersion, setAvailableVersion] = useState<string | null>(null)
  const [updatePercent, setUpdatePercent] = useState<number>(0)
  const [updateTitle, setUpdateTitle] = useState<string>(DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE)
  const [updateSubtitle, setUpdateSubtitle] = useState<string>(DESKTOP_MESSAGES.UPDATER.CHECKING_SUBTITLE)
  const [updateStatusText, setUpdateStatusText] = useState<string>(DESKTOP_MESSAGES.UPDATER.CHECKING_STATUS)
  const [targetVersion, setTargetVersion] = useState<string | null>(null)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const notifiedVersionRef = useRef<string | null>(null)
  const closeModalTimerRef = useRef<number | null>(null)
  const appVersion = getAppVersion()
  const appEnv = getAppEnvironment().toUpperCase()

  useClickOutside(userMenuRef, () => setIsUserMenuOpen(false))

  const handleCloseUpdateModal = useCallback(() => {
    if (!isUpdateModalOpen || isClosingUpdateModal) return
    setIsClosingUpdateModal(true)
    if (closeModalTimerRef.current !== null) {
      window.clearTimeout(closeModalTimerRef.current)
    }
    closeModalTimerRef.current = window.setTimeout(() => {
      setIsUpdateModalOpen(false)
      setIsClosingUpdateModal(false)
      closeModalTimerRef.current = null
    }, 220)
  }, [isUpdateModalOpen, isClosingUpdateModal])

  useEffect(() => {
    return () => {
      if (closeModalTimerRef.current !== null) {
        window.clearTimeout(closeModalTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!isUserMenuOpen && !isUpdateModalOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsUserMenuOpen(false)
        handleCloseUpdateModal()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isUserMenuOpen, isUpdateModalOpen, handleCloseUpdateModal])

  useEffect(() => {
    if (!window.desktop?.subscribeUpdaterStatus) return
    return window.desktop.subscribeUpdaterStatus((state) => {
      if (state.status === "checking") {
        setIsUpdating(true)
        setIsReadyToRestart(false)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.CHECKING_SUBTITLE)
        setUpdateStatusText(DESKTOP_MESSAGES.UPDATER.CHECKING_STATUS)
        setUpdatePercent(0)
      } else if (state.status === "available") {
        setIsUpdating(false)
        setIsReadyToRestart(false)
        setAvailableVersion(state.version)
        setTargetVersion(state.version)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.AVAILABLE_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.AVAILABLE_PROMPT(state.version))
        setUpdateStatusText("")
        setUpdatePercent(0)
      } else if (state.status === "not-available") {
        setIsUpdating(false)
        setIsReadyToRestart(false)
        setAvailableVersion(null)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.UP_TO_DATE_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.UP_TO_DATE_SUBTITLE)
        setUpdatePercent(100)
        setUpdateStatusText(DESKTOP_MESSAGES.UPDATER.UP_TO_DATE_STATUS(state.version ?? ""))
      } else if (state.status === "downloading") {
        setIsUpdating(true)
        setIsReadyToRestart(false)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.INSTALLING_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.INSTALLING_SUBTITLE)
        const pct = typeof state.percent === "number" ? Math.max(0, Math.min(100, Math.round(state.percent))) : 0
        setUpdatePercent(pct)
        setUpdateStatusText(DESKTOP_MESSAGES.UPDATER.DOWNLOADING_STATUS(pct))
      } else if (state.status === "downloaded") {
        setIsUpdating(false)
        setIsReadyToRestart(true)
        setTargetVersion(state.version)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.READY_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.READY_SUBTITLE)
        setUpdatePercent(100)
        setUpdateStatusText("")
        setIsClosingUpdateModal(false)
        setIsUpdateModalOpen(true)
      } else if (state.status === "error") {
        setIsUpdating(false)
        setIsReadyToRestart(false)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.FAILED_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.FAILED_SUBTITLE)
        setUpdatePercent(0)
        setUpdateStatusText(state.message || DESKTOP_MESSAGES.UPDATER.FAILED_DEFAULT)
      }
    })
  }, [])

  useEffect(() => {
    if (!window.desktop?.checkForUpdatesSilently) return
    let cancelled = false

    const runSilentCheck = () => {
      void window.desktop
        ?.checkForUpdatesSilently?.()
        .then((state) => {
          if (cancelled || !state) return
          if (state.status === "available") {
            setAvailableVersion(state.version)
            if (notifiedVersionRef.current !== state.version) {
              notifiedVersionRef.current = state.version
              toast.info(DESKTOP_MESSAGES.UPDATER.AVAILABLE_TOAST(state.version))
            }
          } else if (state.status === "downloaded") {
            setIsReadyToRestart(true)
            setTargetVersion(state.version)
            setAvailableVersion(state.version)
            if (notifiedVersionRef.current !== state.version) {
              notifiedVersionRef.current = state.version
              toast.info(DESKTOP_MESSAGES.UPDATER.READY_TOOLTIP(state.version))
            }
          } else if (state.status === "not-available") {
            setAvailableVersion(null)
            setIsReadyToRestart(false)
          }
        })
        .catch(() => {})
    }

    runSilentCheck()
    const timer = window.setInterval(runSilentCheck, 30 * 60 * 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  const initials = (username || "CU").slice(0, 2).toUpperCase()

  const handleSetTheme = (nextTheme: Theme) => {
    setTheme(nextTheme)
    toast.info(DESKTOP_MESSAGES.GENERAL.THEME_ENABLED(nextTheme))
  }

  const handleStartDownload = () => {
    setIsUpdating(true)
    setIsReadyToRestart(false)
    setUpdateTitle(DESKTOP_MESSAGES.UPDATER.INSTALLING_TITLE)
    setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.INSTALLING_SUBTITLE)
    setUpdatePercent(0)
    setUpdateStatusText(DESKTOP_MESSAGES.UPDATER.STARTING_DOWNLOAD)
    void window.desktop?.startUpdateDownload?.().catch((err) => {
      setIsUpdating(false)
      setUpdateTitle(DESKTOP_MESSAGES.UPDATER.FAILED_TITLE)
      setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.FAILED_SUBTITLE)
      setUpdatePercent(0)
      setUpdateStatusText(err instanceof Error ? err.message : DESKTOP_MESSAGES.UPDATER.FAILED_DEFAULT)
    })
  }

  const handleRestartNow = () => {
    window.desktop?.installDownloadedUpdate?.()
  }

  const handleOpenUpdateModal = () => {
    if (closeModalTimerRef.current !== null) {
      window.clearTimeout(closeModalTimerRef.current)
      closeModalTimerRef.current = null
    }
    setIsClosingUpdateModal(false)
    if (isUpdating) {
      setIsUpdateModalOpen(true)
      return
    }
    if (isReadyToRestart) {
      setUpdateTitle(DESKTOP_MESSAGES.UPDATER.READY_TITLE)
      setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.READY_SUBTITLE)
      setIsUpdateModalOpen(true)
      return
    }
    if (availableVersion) {
      setTargetVersion(availableVersion)
      setUpdateTitle(DESKTOP_MESSAGES.UPDATER.AVAILABLE_TITLE)
      setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.AVAILABLE_PROMPT(availableVersion))
      setUpdateStatusText("")
      setUpdatePercent(0)
      setIsUpdateModalOpen(true)
      return
    }
    setIsUpdating(true)
    setUpdateTitle(DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE)
    setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.CHECKING_SUBTITLE)
    setUpdatePercent(0)
    setUpdateStatusText(DESKTOP_MESSAGES.UPDATER.CHECKING_STATUS)
    setIsUpdateModalOpen(true)
    void window.desktop?.checkForUpdates?.().then((state) => {
      if (state?.status === "error") {
        setIsUpdating(false)
        setUpdateTitle(DESKTOP_MESSAGES.UPDATER.FAILED_TITLE)
        setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.FAILED_SUBTITLE)
        setUpdatePercent(0)
        setUpdateStatusText(state.message || DESKTOP_MESSAGES.UPDATER.FAILED_DEFAULT)
      }
    }).catch((err) => {
      setIsUpdating(false)
      setUpdateTitle(DESKTOP_MESSAGES.UPDATER.FAILED_TITLE)
      setUpdateSubtitle(DESKTOP_MESSAGES.UPDATER.FAILED_SUBTITLE)
      setUpdatePercent(0)
      setUpdateStatusText(err instanceof Error ? err.message : DESKTOP_MESSAGES.UPDATER.FAILED_DEFAULT)
    })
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
            className={`${styles.railButton} ${
              isUpdating
                ? styles.railButtonUpdating
                : isReadyToRestart || availableVersion
                  ? styles.railButtonHasUpdate
                  : ""
            }`}
            onClick={handleOpenUpdateModal}
            aria-label={
              isUpdating
                ? updateStatusText
                : isReadyToRestart && (targetVersion ?? availableVersion)
                  ? DESKTOP_MESSAGES.UPDATER.READY_TOOLTIP(targetVersion ?? availableVersion ?? "")
                  : availableVersion
                    ? DESKTOP_MESSAGES.UPDATER.AVAILABLE_TOOLTIP(availableVersion)
                    : DESKTOP_MESSAGES.UPDATER.DEFAULT_TOOLTIP
            }
            data-tooltip={
              isUpdating
                ? updateStatusText
                : isReadyToRestart && (targetVersion ?? availableVersion)
                  ? DESKTOP_MESSAGES.UPDATER.READY_TOOLTIP(targetVersion ?? availableVersion ?? "")
                  : availableVersion
                    ? DESKTOP_MESSAGES.UPDATER.AVAILABLE_TOOLTIP(availableVersion)
                    : DESKTOP_MESSAGES.UPDATER.DEFAULT_TOOLTIP
            }
          >
            {isUpdating ? (
              <svg className={styles.updateProgressSvg} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle
                  className={styles.updateProgressRingTrack}
                  cx="12"
                  cy="12"
                  r="9"
                  strokeWidth="2.2"
                />
                <circle
                  className={`${styles.updateProgressRingFill} ${
                    updateTitle === DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE
                      ? styles.updateProgressRingIndeterminate
                      : ""
                  }`}
                  cx="12"
                  cy="12"
                  r="9"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeDasharray={56.55}
                  strokeDashoffset={
                    updateTitle === DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE
                      ? 40
                      : 56.55 * (1 - Math.max(0, Math.min(100, updatePercent)) / 100)
                  }
                />
                <path
                  d="M12 8.2v6.2m0 0-2.4-2.4m2.4 2.4 2.4-2.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <UpdateCircleIcon />
            )}
            {!isUpdating && (isReadyToRestart || availableVersion) && (
              <span className={styles.updateAvailableDot} aria-hidden="true" />
            )}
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
                    <div className={styles.popupRole}>{role} · v{appVersion} ({appEnv})</div>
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
          className={`${styles.updateModalBackdrop} ${
            isClosingUpdateModal ? styles.updateModalBackdropClosing : ""
          }`}
          onClick={handleCloseUpdateModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="installingUpdateTitle"
        >
          <div
            className={`${styles.updateModalCard} ${
              isClosingUpdateModal ? styles.updateModalCardClosing : ""
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.updateModalHeader}>
              <h2 id="installingUpdateTitle" className={styles.updateModalTitle}>
                {updateTitle}
              </h2>
              <span className={styles.updateVersionBadge}>
                {targetVersion &&
                (updateTitle === DESKTOP_MESSAGES.UPDATER.AVAILABLE_TITLE ||
                  updateTitle === DESKTOP_MESSAGES.UPDATER.INSTALLING_TITLE ||
                  updateTitle === DESKTOP_MESSAGES.UPDATER.READY_TITLE)
                  ? `v${appVersion} → v${targetVersion}`
                  : `v${appVersion} · ${appEnv}`}
              </span>
            </div>
            <p className={styles.updateModalSubtitle}>{updateSubtitle}</p>
            <div className={styles.updateActionSlot}>
              {updateTitle === DESKTOP_MESSAGES.UPDATER.AVAILABLE_TITLE ? (
                <div className={styles.updatePromptActions}>
                  <button
                    type="button"
                    className={styles.updateSecondaryBtn}
                    onClick={handleCloseUpdateModal}
                  >
                    {DESKTOP_MESSAGES.UPDATER.BTN_LATER}
                  </button>
                  <button
                    type="button"
                    className={styles.updatePrimaryBtn}
                    onClick={handleStartDownload}
                  >
                    {DESKTOP_MESSAGES.UPDATER.BTN_UPDATE_NOW}
                  </button>
                </div>
              ) : updateTitle === DESKTOP_MESSAGES.UPDATER.READY_TITLE ? (
                <div className={styles.updatePromptActions}>
                  <button
                    type="button"
                    className={styles.updateSecondaryBtn}
                    onClick={handleCloseUpdateModal}
                  >
                    {DESKTOP_MESSAGES.UPDATER.BTN_LATER}
                  </button>
                  <button
                    type="button"
                    className={styles.updatePrimaryBtn}
                    onClick={handleRestartNow}
                  >
                    {DESKTOP_MESSAGES.UPDATER.BTN_RESTART_NOW}
                  </button>
                </div>
              ) : (
                <div className={styles.updateStatusStack}>
                  <div className={styles.updateProgressRow}>
                    <div className={styles.updateProgressTrack}>
                      <div
                        className={`${styles.updateProgressFill} ${
                          updateTitle === DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE
                            ? styles.updateProgressIndeterminate
                            : ""
                        }`}
                        style={
                          updateTitle === DESKTOP_MESSAGES.UPDATER.CHECKING_TITLE
                            ? undefined
                            : { width: `${updatePercent}%` }
                        }
                      />
                    </div>
                    <span className={styles.updateProgressText}>{updateStatusText}</span>
                  </div>
                  <button
                    type="button"
                    className={`${styles.updateSecondaryBtn} ${styles.updateCloseFullBtn}`}
                    onClick={handleCloseUpdateModal}
                  >
                    {DESKTOP_MESSAGES.UPDATER.BTN_CLOSE}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
