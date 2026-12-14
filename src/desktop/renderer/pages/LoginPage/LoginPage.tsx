import { useEffect, useRef, useState, type FormEvent } from "react"
import cCodexLogo from "../../assets/icons/c-codex-logo.svg"
import { EyeIcon, EyeOffIcon, FolderOutlineIcon } from "../../assets/icons"
import { APP_CONFIG, AUTH_VALIDATION, DESKTOP_MESSAGES } from "../../constants"
import { useAuthStore } from "../../stores"
import { classifyAuthError } from "../../utils/error-message"
import { MoleculeCanvas } from "./components/MoleculeCanvas"
import { TermsModal } from "./components/TermsModal"
import styles from "./LoginPage.module.scss"

const { MAX_USERNAME_LENGTH, MAX_PASSWORD_LENGTH } = AUTH_VALIDATION

interface LoginPageProps {
  showTermsModal?: boolean
}

export function LoginPage({ showTermsModal = false }: LoginPageProps) {
  const { loginSuccess, agreeTerms, disagreeTerms } = useAuthStore((state) => state.actions)
  const externalError = useAuthStore((state) => state.termsDeclinedError)
  const resetCounter = useAuthStore((state) => state.loginResetCounter)
  const consentStatus = useAuthStore((state) => state.consentStatus)
  const activeTerms = useAuthStore((state) => state.activeTerms)
  const isSubmittingConsent = useAuthStore((state) => state.isSubmittingConsent)
  const usernameInputRef = useRef<HTMLInputElement>(null)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    usernameInputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (resetCounter === 0) return
    setUsername("")
    setPassword("")
    setShowPassword(false)
    setUsernameError(null)
    setPasswordError(null)
    usernameInputRef.current?.focus()
  }, [resetCounter])

  useEffect(() => {
    if (externalError) {
      setErrorMessage(externalError)
    }
  }, [externalError])

  const trimmedUsername = username.trim()
  const isSubmitDisabled = !trimmedUsername || !password || isSubmitting

  const validateUsername = (value: string): string | null => {
    const trimmed = value.trim()
    if (!trimmed) return DESKTOP_MESSAGES.AUTH.USERNAME_REQUIRED
    if (trimmed.length > MAX_USERNAME_LENGTH) {
      return DESKTOP_MESSAGES.AUTH.USERNAME_TOO_LONG(MAX_USERNAME_LENGTH)
    }
    return null
  }

  const validatePassword = (value: string): string | null => {
    if (!value) return DESKTOP_MESSAGES.AUTH.PASSWORD_REQUIRED
    if (value.length > MAX_PASSWORD_LENGTH) {
      return DESKTOP_MESSAGES.AUTH.PASSWORD_TOO_LONG(MAX_PASSWORD_LENGTH)
    }
    return null
  }

  const handleUsernameBlur = () => {
    const trimmed = username.trim()
    if (trimmed !== username) {
      setUsername(trimmed)
    }
    setUsernameError(validateUsername(trimmed))
  }

  const handlePasswordBlur = () => {
    setPasswordError(validatePassword(password))
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return

    const trimmed = username.trim()
    if (trimmed !== username) {
      setUsername(trimmed)
    }

    const nextUsernameError = validateUsername(trimmed)
    const nextPasswordError = validatePassword(password)
    setUsernameError(nextUsernameError)
    setPasswordError(nextPasswordError)

    if (nextUsernameError || nextPasswordError) {
      return
    }

    setErrorMessage(null)
    setIsSubmitting(true)
    try {
      await window.desktop.login(trimmed, password)
      setPassword("")
      loginSuccess(trimmed)
    } catch (error) {
      const { message, isGlobalToast } = classifyAuthError(error)
      if (!isGlobalToast) {
        setErrorMessage(message)
      }
      setPassword("")
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className={styles.viewLogin}>
      {/* Left Branding Column */}
      <div className={styles.loginLeft}>
        <MoleculeCanvas className={styles.moleculeCanvas} />

        <div className={styles.brandContent}>
          <div className={styles.loginLogo}>
            <img src={cCodexLogo} alt="C-CodeX Logo" />
          </div>
          <div className={styles.brandTitle}>
            C-<span className={styles.brandTitleAccent}>CodeX</span>
          </div>
          <div className={styles.brandSubtitle}>AI Coding Assistant · Desktop App</div>

          <div className={styles.featureList}>
            <div className={styles.featureCard}>
              <div className={styles.featureIcon}>
                <FolderOutlineIcon size={15} />
              </div>
              <div>
                <div className={styles.featureTitle}>Project-based Access</div>
                <div className={styles.featureDesc}>Work in the projects assigned to you</div>
              </div>
            </div>

            <div className={styles.featureCard}>
              <div className={styles.featureIcon}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3.5 4.5 7 8l-3.5 3.5M8.5 11.5h4"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div>
                <div className={styles.featureTitle}>AI Chat + Coding Agent</div>
                <div className={styles.featureDesc}>Work in your workspace folder</div>
              </div>
            </div>

            <div className={styles.featureCard}>
              <div className={styles.featureIcon}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="5" cy="4.5" r="1.7" stroke="currentColor" strokeWidth="1.4" />
                  <circle cx="11" cy="4.5" r="1.7" stroke="currentColor" strokeWidth="1.4" />
                  <circle cx="8" cy="11.5" r="1.7" stroke="currentColor" strokeWidth="1.4" />
                  <path
                    d="M6.2 5.8 7.5 9.8M9.8 5.8 8.5 9.8"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <div>
                <div className={styles.featureTitle}>Multi-model Support</div>
                <div className={styles.featureDesc}>OpenAI, Claude, DeepSeek</div>
              </div>
            </div>
          </div>
        </div>

        <div className={styles.poweredByFooter}>
          <span>Powered by</span>
          <span>CMC Global</span>
        </div>
      </div>

      {/* Right Form Column */}
      <div className={styles.loginRight}>
        <div className={styles.formWrap}>
          <div className={styles.formTitle}>Sign in</div>
          <div className={styles.formSubtitle}>Use your CMC Global account to continue</div>

          {errorMessage && <div className={styles.loginError}>{errorMessage}</div>}

          <form onSubmit={handleSubmit} noValidate>
            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor="loginUser">
                Username
              </label>
              <input
                ref={usernameInputRef}
                id="loginUser"
                className={`${styles.input} ${usernameError ? styles.inputError : ""}`}
                type="text"
                value={username}
                maxLength={MAX_USERNAME_LENGTH}
                autoFocus
                onChange={(e) => {
                  const sanitized = e.target.value.replace(/\s+/g, "")
                  setUsername(sanitized)
                  if (usernameError) setUsernameError(null)
                  if (errorMessage) setErrorMessage(null)
                }}
                onBlur={handleUsernameBlur}
                placeholder="e.g. username"
                aria-invalid={Boolean(usernameError)}
                aria-describedby={usernameError ? "loginUserError" : undefined}
                required
              />
              {usernameError && (
                <div id="loginUserError" className={styles.fieldError} role="alert">
                  {usernameError}
                </div>
              )}
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor="loginPass">
                Password
              </label>
              <div className={styles.passwordInputWrap}>
                <input
                  id="loginPass"
                  className={`${styles.input} ${styles.passwordInput} ${passwordError ? styles.inputError : ""}`}
                  type={showPassword ? "text" : "password"}
                  value={password}
                  maxLength={MAX_PASSWORD_LENGTH}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (passwordError) setPasswordError(null)
                    if (errorMessage) setErrorMessage(null)
                  }}
                  onBlur={handlePasswordBlur}
                  placeholder="••••••••"
                  aria-invalid={Boolean(passwordError)}
                  aria-describedby={passwordError ? "loginPassError" : undefined}
                  required
                />
                <button
                  type="button"
                  className={styles.passwordToggleBtn}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  title={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                </button>
              </div>
              {passwordError && (
                <div id="loginPassError" className={styles.fieldError} role="alert">
                  {passwordError}
                </div>
              )}
            </div>

            <div className={styles.poaRow}>
              <span className={styles.ldapBadge}>
                <span className={styles.ldapDot} />
                LDAP · CMC Global
              </span>
            </div>

            <button type="submit" className={styles.submitBtn} disabled={isSubmitDisabled}>
              {isSubmitting && <span className={styles.submitSpinner} aria-hidden="true" />}
              <span>{isSubmitting ? "Signing in…" : "Sign in with CMC Account"}</span>
            </button>
          </form>

          <div className={styles.helpRow}>
            Need help signing in?{" "}
            <a
              href={APP_CONFIG.AMS_SUPPORT_URL}
              target="_blank"
              rel="noreferrer"
              className={styles.helpLink}
            >
              Contact AMS support
            </a>
          </div>
        </div>
      </div>

      {showTermsModal && (
        <TermsModal
          version={consentStatus?.mandatory?.version}
          activeTerms={activeTerms}
          isSubmitting={isSubmittingConsent}
          onAgree={() => void agreeTerms()}
          onDisagree={disagreeTerms}
        />
      )}
    </div>
  )
}
