import { useEffect, useRef, useState } from "react"
import type { ActiveTerm } from "../../../../../contracts/consents"
import { APP_CONFIG } from "../../../constants"
import { useModalFocusLock } from "../../../hooks/useModalFocusLock"
import styles from "./TermsModal.module.scss"

interface TermsModalProps {
  version?: string
  activeTerms?: ActiveTerm[]
  isSubmitting?: boolean
  onAgree: () => void
  onDisagree: () => void
}

export function TermsModal({
  version,
  activeTerms = [],
  isSubmitting = false,
  onAgree,
  onDisagree,
}: TermsModalProps) {
  const mandatoryTerm = activeTerms.find((term) => term.type === "mandatory") ?? activeTerms[0]
  const displayVersion = mandatoryTerm?.version || version || APP_CONFIG.TERMS_VERSION
  const cardRef = useRef<HTMLDivElement>(null)
  const scrollboxRef = useRef<HTMLDivElement>(null)
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false)
  const [agreedTerms, setAgreedTerms] = useState(false)
  const [agreedPrivacy, setAgreedPrivacy] = useState(false)

  useModalFocusLock(cardRef, { initialFocusRef: scrollboxRef })

  const handleScroll = () => {
    if (hasScrolledToBottom) return
    const box = scrollboxRef.current
    if (!box) return
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 25) {
      setHasScrolledToBottom(true)
    }
  }

  // Terms shorter than the box never fire onScroll, so unlock once the content is laid out and fits
  useEffect(() => {
    const box = scrollboxRef.current
    if (box && box.scrollHeight <= box.clientHeight + 25) setHasScrolledToBottom(true)
  }, [activeTerms])

  const canContinue = hasScrolledToBottom && agreedTerms && agreedPrivacy && !isSubmitting

  return (
    <div className={styles.overlay}>
      <div
        ref={cardRef}
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="termsHeading"
      >
        <div className={styles.headerRow}>
          <div className={styles.titleGroup}>
            <span id="termsHeading" className={styles.title}>
              Terms and conditions
            </span>
            <span className={styles.versionBadge}>{displayVersion}</span>
          </div>

          <div
            className={`${styles.scrollHint} ${hasScrolledToBottom ? styles.scrollReady : ""}`}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 3v10M4 9l4 4 4-4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              {hasScrolledToBottom
                ? "Terms read. You can now agree to continue."
                : "Please scroll down to the bottom to enable agreement"}
            </span>
          </div>
        </div>

        <div className={styles.scrollbox} ref={scrollboxRef} tabIndex={0} onScroll={handleScroll}>
          {activeTerms.length > 0 ? (
            activeTerms.map((term, index) => (
              <div key={term.id}>
                {index > 0 && <div className={styles.dashedDivider} />}
                <div className={styles.sectionTitle}>
                  {term.title}{" "}
                  <span className={styles.policyVersion}>v{term.version}</span>
                </div>
                <p className={styles.paragraph} style={{ whiteSpace: "pre-wrap" }}>
                  {term.content}
                </p>
              </div>
            ))
          ) : (
            <p className={styles.paragraph}>Unable to load Terms and Conditions content.</p>
          )}

          <div className={styles.endNotice}>
            ✓ You have reached the end of the Terms and Conditions
          </div>
        </div>

        <div className={styles.checkboxGroup}>
          <label className={`${styles.agreeItem} ${!hasScrolledToBottom ? styles.disabled : ""}`}>
            <input
              type="checkbox"
              disabled={!hasScrolledToBottom}
              checked={agreedTerms}
              onChange={(e) => setAgreedTerms(e.target.checked)}
            />
            <span>
              I have read and agree to the{" "}
              <a
                className={styles.underlineLink}
                href={APP_CONFIG.TERMS_OF_USE_URL}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                Terms of Use
              </a>{" "}
              *
            </span>
          </label>

          <label className={`${styles.agreeItem} ${!hasScrolledToBottom ? styles.disabled : ""}`}>
            <input
              type="checkbox"
              disabled={!hasScrolledToBottom}
              checked={agreedPrivacy}
              onChange={(e) => setAgreedPrivacy(e.target.checked)}
            />
            <span>
              I have read and agree to the{" "}
              <a
                className={styles.underlineLink}
                href={APP_CONFIG.PRIVACY_POLICY_URL}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                Privacy Policy
              </a>{" "}
              *
            </span>
          </label>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.disagreeBtn}
            disabled={isSubmitting}
            onClick={onDisagree}
          >
            Disagree
          </button>
          <button
            type="button"
            className={styles.agreeBtn}
            disabled={!canContinue}
            onClick={onAgree}
          >
            {isSubmitting ? "Submitting…" : "I Agree"}
          </button>
        </div>
      </div>
    </div>
  )
}