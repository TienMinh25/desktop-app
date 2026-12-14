import { useRef } from "react"
import {
  FolderOutlineIcon,
  GlobeIcon,
  TerminalIcon,
  WarningTriangleIcon,
} from "../../../../../assets/icons"
import { useModalFocusLock } from "../../../../../hooks/useModalFocusLock"
import styles from "../PromptBar.module.scss"

interface FullAccessModalProps {
  isOpen: boolean
  dontWarnAgain: boolean
  onDontWarnAgainChange: (checked: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}

export function FullAccessModal({
  isOpen,
  dontWarnAgain,
  onDontWarnAgainChange,
  onCancel,
  onConfirm,
}: FullAccessModalProps) {
  const modalRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useModalFocusLock(modalRef, {
    enabled: isOpen,
    initialFocusRef: cancelRef,
    onEscape: onCancel,
  })

  if (!isOpen) return null

  return (
    <div className={styles.fullAccessOverlay} onClick={onCancel}>
      <div
        ref={modalRef}
        className={styles.fullAccessModal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fullAccessTitle"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.fullAccessHeader}>
          <span className={styles.fullAccessBadgeIcon} aria-hidden="true">
            <WarningTriangleIcon size={18} />
          </span>
          <h2 id="fullAccessTitle" className={styles.fullAccessTitle}>
            Turn on Full Access?
          </h2>
        </div>

        <p className={styles.fullAccessIntro}>
          C-CodeX will be able to run commands, use the internet, and create and edit files
          anywhere on this computer without your permission. This includes but is not limited to:
        </p>

        <div className={styles.fullAccessCapabilities}>
          <div className={styles.fullAccessCapabilityRow}>
            <span className={styles.fullAccessCapIcon} aria-hidden="true">
              <FolderOutlineIcon size={16} />
            </span>
            <div>
              <div className={styles.fullAccessCapTitle}>Files and folders</div>
              <div className={styles.fullAccessCapDesc}>
                Read, create, modify, upload, or delete files anywhere on this computer
              </div>
            </div>
          </div>

          <div className={styles.fullAccessCapabilityRow}>
            <span className={styles.fullAccessCapIcon} aria-hidden="true">
              <TerminalIcon size={16} />
            </span>
            <div>
              <div className={styles.fullAccessCapTitle}>Terminal commands</div>
              <div className={styles.fullAccessCapDesc}>
                Run commands, install software, and change system settings
              </div>
            </div>
          </div>

          <div className={styles.fullAccessCapabilityRow}>
            <span className={styles.fullAccessCapIcon} aria-hidden="true">
              <GlobeIcon size={16} />
            </span>
            <div>
              <div className={styles.fullAccessCapTitle}>Internet and connected apps</div>
              <div className={styles.fullAccessCapDesc}>
                Access websites, send data, and use enabled plugins
              </div>
            </div>
          </div>
        </div>

        <p className={styles.fullAccessRiskNote}>
          This comes with risks like loss or exposure of sensitive data and prompt injection. You
          can turn this off at any time.
        </p>

        <label className={styles.fullAccessCheckboxRow}>
          <input
            type="checkbox"
            checked={dontWarnAgain}
            onChange={(e) => onDontWarnAgainChange(e.target.checked)}
          />
          <span>Don&apos;t warn me again</span>
        </label>

        <div className={styles.fullAccessActions}>
          <button
            ref={cancelRef}
            type="button"
            className={styles.fullAccessCancelBtn}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button type="button" className={styles.fullAccessConfirmBtn} onClick={onConfirm}>
            <WarningTriangleIcon size={14} />
            <span>Confirm</span>
          </button>
        </div>
      </div>
    </div>
  )
}
