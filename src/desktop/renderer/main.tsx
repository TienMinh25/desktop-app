import { StrictMode, useCallback, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { HARNESS_COMMAND_TYPES, HARNESS_EVENT_TYPES } from "../../contracts/message-types"
import styles from "./App.module.scss"
import { AlertCircleIcon, CheckCircleIcon, InfoCircleIcon } from "./assets/icons"
import { TitleBar } from "./components/layout/TitleBar/TitleBar"
import { ConfirmModal } from "./components/ui/ConfirmModal/ConfirmModal"
import { StartupSplash } from "./components/ui/StartupSplash/StartupSplash"
import {
  DebugLogViewer,
  DebugLogWindowPage,
} from "./components/ui/DebugLogViewer/DebugLogViewer"
import { buildLocalStoreSnapshots } from "./utils/debug-log"
import { APP_CONFIG, DEBUG_LOG_CONFIG, DESKTOP_MESSAGES } from "./constants"
import { LoginPage } from "./pages/LoginPage/LoginPage"
import { NoProjectPage } from "./pages/NoProjectPage/NoProjectPage"
import { WorkspacePage } from "./pages/WorkspacePage/WorkspacePage"
import {
  toast,
  useAuthStore,
  useChatStore,
  useCustomizeStore,
  useDebugLogStore,
  useProjectStore,
  usePromptSettingsStore,
  useThemeStore,
  useToastStore,
} from "./stores"
import "./styles/global.scss"
import { installDesktopBridgeInterceptor } from "./utils/ipc-interceptor"

// Mounts on every sign-in, so project sync & chat runtime reset cleanly per session
function SignedInApp() {
  const { initProjects, dismissRemovedProjects, reset: resetProjects } = useProjectStore((state) => state.actions)
  const removedProjects = useProjectStore((state) => state.removedProjects)
  const { reset: resetChat } = useChatStore((state) => state.actions)
  const { reset: resetCustomize } = useCustomizeStore((state) => state.actions)
  const { reset: resetPromptSettings } = usePromptSettingsStore((state) => state.actions)
  const isLoaded = useProjectStore((state) => state.isLoaded)
  const loadError = useProjectStore((state) => state.loadError)
  const assignedProjects = useProjectStore((state) => state.assignedProjects)

  useEffect(() => {
    const unsubscribe = initProjects()
    return () => {
      unsubscribe()
      resetProjects()
      resetChat()
      resetCustomize()
      resetPromptSettings()
    }
  }, [initProjects, resetProjects, resetChat, resetCustomize, resetPromptSettings])

  return (
    <>
      {isLoaded && !loadError && assignedProjects.length === 0 ? <NoProjectPage /> : <WorkspacePage />}
      {/* Here, not in WorkspacePage, so it also shows when the last project is gone */}
      {removedProjects.length > 0 && (
        <ConfirmModal
          title={DESKTOP_MESSAGES.PROJECTS.REMOVED_TITLE}
          message={DESKTOP_MESSAGES.PROJECTS.REMOVED_BODY(removedProjects.map((project) => project.name).join(", "))}
          confirmLabel="OK"
          cancelLabel={null}
          onConfirm={dismissRemovedProjects}
          onCancel={dismissRemovedProjects}
        />
      )}
    </>
  )
}

function getAuthOverlayMessage(params: {
  isSigningOut: boolean
  isSubmittingConsent: boolean
  isAuthLoading: boolean
  isAuthenticated: boolean
  isConsentLoading: boolean
  needsTermsAcceptance: boolean
  isProjectsLoaded: boolean
}): string | null {
  if (params.isSigningOut) return "Signing out…"
  if (params.isAuthLoading) return "Checking sign-in status…"
  if (params.isAuthenticated) {
    if (params.isSubmittingConsent || params.isConsentLoading) return "Preparing workspace…"
    if (!params.needsTermsAcceptance && !params.isProjectsLoaded) return "Preparing workspace…"
  }
  return null
}

function AppContent() {
  const authState = useAuthStore((state) => state.authState)
  const isAuthLoading = useAuthStore((state) => state.isAuthLoading)
  const consentStatus = useAuthStore((state) => state.consentStatus)
  const isConsentLoading = useAuthStore((state) => state.isConsentLoading)
  const isSignOutConfirmOpen = useAuthStore((state) => state.isSignOutConfirmOpen)
  const isSigningOut = useAuthStore((state) => state.isSigningOut)
  const isSubmittingConsent = useAuthStore((state) => state.isSubmittingConsent)
  const isProjectsLoaded = useProjectStore((state) => state.isLoaded)
  const { initAuth, confirmSignOut, closeSignOutConfirm } = useAuthStore((state) => state.actions)

  const theme = useThemeStore((state) => state.theme)
  const activeToast = useToastStore((state) => state.activeToast)
  const { dismissToast } = useToastStore((state) => state.actions)
  const [showStartupSplash, setShowStartupSplash] = useState(true)
  const handleSplashComplete = useCallback(() => setShowStartupSplash(false), [])

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme)
  }, [theme])

  useEffect(() => installDesktopBridgeInterceptor(), [])
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return
    const channel = new BroadcastChannel(DEBUG_LOG_CONFIG.SYNC_CHANNEL)
    channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === "request-stores") {
        channel.postMessage({ type: "stores-snapshot", snapshots: buildLocalStoreSnapshots() })
      } else if (event.data?.type === "clear-logs") {
        useDebugLogStore.getState().actions.clearLogs()
      } else if (event.data?.type === "toggle-capturing") {
        useDebugLogStore.getState().actions.toggleCapturing()
      }
    }
    return () => channel.close()
  }, [])
  useEffect(() => initAuth(), [initAuth])

  useEffect(() => {
    const unsubscribe = window.desktop.subscribeHarnessEvents((event) => {
      if (event.type === HARNESS_EVENT_TYPES.PONG) toast.success(DESKTOP_MESSAGES.CHAT.HARNESS_CONNECTED)
    })
    window.desktop.sendHarnessCommand({
      type: HARNESS_COMMAND_TYPES.PING,
      requestId: crypto.randomUUID(),
    })
    return unsubscribe
  }, [])

  const isCheckingAuthOrConsent = isAuthLoading || (Boolean(authState?.authenticated) && isConsentLoading)
  const needsTermsAcceptance = Boolean(
    authState?.authenticated && consentStatus && !consentStatus.can_continue,
  )
  const overlayMessage = getAuthOverlayMessage({
    isSigningOut,
    isSubmittingConsent,
    isAuthLoading,
    isAuthenticated: Boolean(authState?.authenticated),
    isConsentLoading,
    needsTermsAcceptance,
    isProjectsLoaded,
  })

  return (
    <div className={styles.appWindow}>
      <TitleBar title={APP_CONFIG.APP_TITLE} />
      <div className={styles.viewStage}>
        {!authState?.authenticated || needsTermsAcceptance ? (
          <LoginPage showTermsModal={needsTermsAcceptance} />
        ) : isCheckingAuthOrConsent ? null : (
          <SignedInApp key={authState.username ?? "signed-in"} />
        )}

        <div
          className={`${styles.authOverlay} ${overlayMessage ? styles.authOverlayVisible : styles.authOverlayHidden}`}
          role="status"
          aria-live="polite"
          aria-hidden={!overlayMessage}
        >
          <div className={styles.authOverlayCard}>
            <span className={styles.authOverlaySpinner} aria-hidden="true" />
            <span className={styles.authOverlayText}>{overlayMessage ?? "Signing in…"}</span>
          </div>
        </div>

        {isSignOutConfirmOpen && (
          <ConfirmModal
            title={DESKTOP_MESSAGES.AUTH.SIGN_OUT_TITLE}
            message={DESKTOP_MESSAGES.AUTH.SIGN_OUT_CONFIRM}
            confirmLabel="Sign out"
            cancelLabel="Cancel"
            variant="danger"
            onConfirm={confirmSignOut}
            onCancel={closeSignOutConfirm}
          />
        )}

        {showStartupSplash && <StartupSplash onComplete={handleSplashComplete} />}

        <DebugLogViewer />

        {activeToast && (
          <div
            className={`${styles.appToast} ${
              activeToast.type === "error"
                ? styles.toastError
                : activeToast.type === "success"
                  ? styles.toastSuccess
                  : activeToast.type === "warning"
                    ? styles.toastWarning
                    : styles.toastInfo
            }`}
            role={activeToast.type === "error" ? "alert" : "status"}
            aria-live={activeToast.type === "error" ? "assertive" : "polite"}
          >
            <span className={styles.toastIcon} aria-hidden="true">
              {activeToast.type === "error" ? (
                <AlertCircleIcon size={16} />
              ) : activeToast.type === "success" ? (
                <CheckCircleIcon size={16} />
              ) : (
                <InfoCircleIcon size={16} />
              )}
            </span>
            <span className={styles.toastMessage}>{activeToast.message}</span>
            <button
              type="button"
              className={styles.toastClose}
              onClick={dismissToast}
              aria-label="Close notification"
            >
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function DebugLogWindowApp() {
  const theme = useThemeStore((state) => state.theme)

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme)
  }, [theme])

  return <DebugLogWindowPage />
}

const isLogWindow = new URLSearchParams(window.location.search).get("view") === "logs"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isLogWindow ? <DebugLogWindowApp /> : <AppContent />}
  </StrictMode>,
)
