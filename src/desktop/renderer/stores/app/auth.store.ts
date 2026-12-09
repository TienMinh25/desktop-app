import { AUTH_SERVICE_UNAVAILABLE_MESSAGE, type AuthState } from "../../../../contracts/auth"
import type { ActiveTerm, ConsentStatusData } from "../../../../contracts/consents"
import { DESKTOP_MESSAGES } from "../../constants"
import { formatGeneralErrorMessage } from "../../utils/error-message"
import { createAppStore } from "../create-store"
import { toast } from "./toast.store"

const AUTH_ACTIONS = {
  EVENT_STATE: "auth/eventState",
  INIT_LOADED: "auth/initLoaded",
  INIT_FAILED: "auth/initFailed",
  LOGIN_SUCCESS: "auth/loginSuccess",
  CONSENT_LOADING: "auth/consentLoading",
  CONSENT_LOADED: "auth/consentLoaded",
  CONSENT_FAILED: "auth/consentFailed",
  CONSENT_SUBMITTING: "auth/consentSubmitting",
  AGREE_TERMS: "auth/agreeTerms",
  DISAGREE_TERMS: "auth/disagreeTerms",
  OPEN_SIGN_OUT_CONFIRM: "auth/openSignOutConfirm",
  CLOSE_SIGN_OUT_CONFIRM: "auth/closeSignOutConfirm",
  CONFIRM_SIGN_OUT: "auth/confirmSignOut",
  LOGGED_OUT: "auth/loggedOut",
} as const

interface AuthStoreState {
  authState: AuthState | null
  isAuthLoading: boolean
  consentStatus: ConsentStatusData | null
  activeTerms: ActiveTerm[]
  isConsentLoading: boolean
  isSubmittingConsent: boolean
  termsDeclinedError: string | null
  loginResetCounter: number
  isSignOutConfirmOpen: boolean
  isSigningOut: boolean

  actions: {
    initAuth: () => () => void
    loginSuccess: (username: string) => void
    agreeTerms: () => Promise<void>
    disagreeTerms: () => void
    openSignOutConfirm: () => void
    closeSignOutConfirm: () => void
    confirmSignOut: () => void
  }
}

export const useAuthStore = createAppStore<AuthStoreState>("AuthStore", (set, get) => {
  let consentCheckInFlight: Promise<void> | null = null
  let isIntentionalSignOut = false

  const refreshConsentStatus = () => {
    if (consentCheckInFlight) return consentCheckInFlight
    consentCheckInFlight = (async () => {
      set({ isConsentLoading: true }, false, AUTH_ACTIONS.CONSENT_LOADING)
      try {
        const status = await window.desktop.getConsentStatus("en")
        const terms = status.can_continue
          ? []
          : await window.desktop.getActiveTerms({ language: "en" }).catch(() => [])
        set(
          { consentStatus: status, activeTerms: terms, isConsentLoading: false },
          false,
          AUTH_ACTIONS.CONSENT_LOADED,
        )
      } catch (error) {
        if (get().authState?.authenticated) {
          toast.error(formatGeneralErrorMessage(error, DESKTOP_MESSAGES.AUTH.VERIFY_TERMS_FAILED))
        }
        set(
          { consentStatus: null, activeTerms: [], isConsentLoading: false },
          false,
          AUTH_ACTIONS.CONSENT_FAILED,
        )
      } finally {
        consentCheckInFlight = null
      }
    })()
    return consentCheckInFlight
  }

  return {
    authState: null,
    isAuthLoading: true,
    consentStatus: null,
    activeTerms: [],
    isConsentLoading: false,
    isSubmittingConsent: false,
    termsDeclinedError: null,
    loginResetCounter: 0,
    isSignOutConfirmOpen: false,
    isSigningOut: false,

    actions: {
      initAuth: () => {
        let active = true
        let receivedAuthEvent = false

        const applyAuthState = (state: AuthState, actionType: string) => {
          set(
            {
              authState: state,
              isAuthLoading: false,
              ...(state.authenticated ? {} : { consentStatus: null, activeTerms: [], isConsentLoading: false }),
            },
            false,
            actionType,
          )
          if (state.authenticated) {
            void refreshConsentStatus()
          }
        }

        const unsubscribe = window.desktop.subscribeAuthState((state) => {
          receivedAuthEvent = true
          const wasAuthenticated = Boolean(get().authState?.authenticated)
          applyAuthState(state, AUTH_ACTIONS.EVENT_STATE)
          if (wasAuthenticated && !state.authenticated && !isIntentionalSignOut) {
            toast.error(DESKTOP_MESSAGES.AUTH.SESSION_EXPIRED)
          }
        })

        void window.desktop
          .getAuthState()
          .then((state) => {
            if (active && !receivedAuthEvent) {
              applyAuthState(state, AUTH_ACTIONS.INIT_LOADED)
            }
          })
          .catch(() => {
            if (active) set({ isAuthLoading: false }, false, AUTH_ACTIONS.INIT_FAILED)
          })

        return () => {
          active = false
          unsubscribe()
        }
      },

      loginSuccess: (username) => {
        set(
          {
            termsDeclinedError: null,
            authState: { authenticated: true, username },
          },
          false,
          AUTH_ACTIONS.LOGIN_SUCCESS,
        )
        void refreshConsentStatus()
      },

      agreeTerms: async () => {
        if (get().isSubmittingConsent) return
        const { consentStatus: status, activeTerms } = get()
        set({ isSubmittingConsent: true }, false, AUTH_ACTIONS.CONSENT_SUBMITTING)
        try {
          const mandatoryTermId =
            activeTerms.find((t) => t.type === "mandatory")?.id ?? status?.mandatory?.terms_id
          if (mandatoryTermId && mandatoryTermId > 0 && !status?.mandatory?.accepted) {
            await window.desktop.submitConsent({
              terms_id: mandatoryTermId,
              consent: true,
            })
          }
          const optionalTermId =
            activeTerms.find((t) => t.type === "optional")?.id ?? status?.optional?.terms_id
          if (
            optionalTermId &&
            optionalTermId > 0 &&
            status?.optional?.needs_consent &&
            !status.optional.accepted
          ) {
            await window.desktop.submitConsent({
              terms_id: optionalTermId,
              consent: true,
            })
          }
          const nextStatus = await window.desktop.getConsentStatus("en")
          set(
            { consentStatus: nextStatus, activeTerms: [], isSubmittingConsent: false },
            false,
            AUTH_ACTIONS.AGREE_TERMS,
          )
        } catch (error) {
          if (get().authState?.authenticated) {
            toast.error(formatGeneralErrorMessage(error, DESKTOP_MESSAGES.AUTH.SUBMIT_TERMS_FAILED))
          }
          set({ isSubmittingConsent: false }, false, AUTH_ACTIONS.CONSENT_FAILED)
        }
      },

      disagreeTerms: () => {
        set(
          (state) => ({
            loginResetCounter: state.loginResetCounter + 1,
            consentStatus: null,
            activeTerms: [],
            isConsentLoading: false,
            termsDeclinedError:
              "You must agree to the Terms of Use and Privacy Policy to access C-CodeX Assistant.",
          }),
          false,
          AUTH_ACTIONS.DISAGREE_TERMS,
        )
        isIntentionalSignOut = true
        void window.desktop
          .logout({ force: true })
          .catch(() => {})
          .finally(() => {
            isIntentionalSignOut = false
            set({ authState: { authenticated: false, username: null } }, false, AUTH_ACTIONS.LOGGED_OUT)
          })
      },

      openSignOutConfirm: () =>
        set({ isSignOutConfirmOpen: true }, false, AUTH_ACTIONS.OPEN_SIGN_OUT_CONFIRM),
      closeSignOutConfirm: () =>
        set({ isSignOutConfirmOpen: false }, false, AUTH_ACTIONS.CLOSE_SIGN_OUT_CONFIRM),

      confirmSignOut: () => {
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          set({ isSignOutConfirmOpen: false }, false, AUTH_ACTIONS.CONFIRM_SIGN_OUT)
          toast.error(AUTH_SERVICE_UNAVAILABLE_MESSAGE)
          return
        }
        set({ isSignOutConfirmOpen: false, isSigningOut: true }, false, AUTH_ACTIONS.CONFIRM_SIGN_OUT)
        isIntentionalSignOut = true
        void window.desktop
          .logout()
          .then(() =>
            set(
              { consentStatus: null, authState: { authenticated: false, username: null } },
              false,
              AUTH_ACTIONS.LOGGED_OUT,
            ),
          )
          .catch((error) => {
            toast.error(formatGeneralErrorMessage(error, AUTH_SERVICE_UNAVAILABLE_MESSAGE))
          })
          .finally(() => {
            isIntentionalSignOut = false
            set({ isSigningOut: false }, false, AUTH_ACTIONS.LOGGED_OUT)
          })
      },
    },
  }
})
