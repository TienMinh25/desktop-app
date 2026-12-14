import { useRef, useState } from "react"
import type { ApprovalMode } from "../../../../../../../contracts/permissions"
import {
  ApprovalAutoSafeIcon,
  ApprovalFullAccessIcon,
  ApprovalManualIcon,
  CheckIcon,
  ChevronDownIcon,
} from "../../../../../assets/icons"
import { useClickOutside } from "../../../../../hooks/useClickOutside"
import styles from "../PromptBar.module.scss"

const APPROVAL_MODE_OPTIONS: ReadonlyArray<{
  value: ApprovalMode
  label: string
  description: string
  isDanger?: boolean
}> = [
  {
    value: "manual",
    label: "Ask for approval",
    description: "Always ask to edit external files and use the internet",
  },
  {
    value: "auto-safe",
    label: "Approve for me",
    description: "Only ask for actions detected as potentially unsafe",
  },
  {
    value: "full-access",
    label: "Full access",
    description: "Unrestricted access to the internet and any file on your computer",
    isDanger: true,
  },
]

function ApprovalModeIcon({ mode }: { mode: ApprovalMode }) {
  if (mode === "manual") return <ApprovalManualIcon />
  if (mode === "auto-safe") return <ApprovalAutoSafeIcon />
  return <ApprovalFullAccessIcon />
}

interface ApprovalModeMenuProps {
  approvalMode: ApprovalMode
  onSelectMode: (mode: ApprovalMode) => void
}

export function ApprovalModeMenu({ approvalMode, onSelectMode }: ApprovalModeMenuProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useClickOutside(containerRef, () => setIsOpen(false))

  const selectedOption =
    APPROVAL_MODE_OPTIONS.find((item) => item.value === approvalMode) ?? APPROVAL_MODE_OPTIONS[0]!

  return (
    <div className={styles.approvalMenuContainer} ref={containerRef}>
      <button
        type="button"
        className={`${styles.approvalTriggerButton} ${
          approvalMode === "full-access" ? styles.approvalTriggerDanger : ""
        } ${isOpen ? styles.approvalTriggerActive : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-label="Approval mode"
        title="Choose how C-CodeX actions are approved"
      >
        <ApprovalModeIcon mode={approvalMode} />
        <span>{selectedOption.label}</span>
        <ChevronDownIcon size={10} className={styles.chevronIcon} />
      </button>

      {isOpen && (
        <div className={styles.approvalPopover} role="menu" aria-label="Approval options">
          <div className={styles.approvalPopoverHeader}>
            <span>How should C-CodeX actions be approved?</span>
          </div>
          {APPROVAL_MODE_OPTIONS.map((option) => {
            const isSelected = approvalMode === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                className={`${styles.approvalOptionItem} ${
                  option.isDanger ? styles.approvalOptionDanger : ""
                } ${isSelected ? styles.approvalOptionSelected : ""}`}
                onClick={() => {
                  setIsOpen(false)
                  onSelectMode(option.value)
                }}
              >
                <span className={styles.approvalOptionIcon}>
                  <ApprovalModeIcon mode={option.value} />
                </span>
                <span className={styles.approvalOptionContent}>
                  <span className={styles.approvalOptionTitle}>{option.label}</span>
                  <span className={styles.approvalOptionDescription}>{option.description}</span>
                </span>
                {isSelected && <CheckIcon size={14} className={styles.approvalCheckIcon} />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
