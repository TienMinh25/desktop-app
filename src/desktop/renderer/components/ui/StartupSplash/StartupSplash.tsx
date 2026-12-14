import { useEffect, useState } from "react"
import cCodexLogo from "../../../assets/icons/c-codex-logo.svg"
import styles from "./StartupSplash.module.scss"

const BOOT_STEPS = [
  "INITIALIZING NEURAL CORE...",
  "CALIBRATING AGENT HARNESS...",
  "SYSTEM ONLINE — READY",
] as const

interface StartupSplashProps {
  onComplete: () => void
}

export function StartupSplash({ onComplete }: StartupSplashProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [isExiting, setIsExiting] = useState(false)

  useEffect(() => {
    const t1 = window.setTimeout(() => setStepIndex(1), 950)
    const t2 = window.setTimeout(() => setStepIndex(2), 2050)
    const t3 = window.setTimeout(() => setIsExiting(true), 2900)
    const t4 = window.setTimeout(() => onComplete(), 3260)

    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
      window.clearTimeout(t4)
    }
  }, [onComplete])

  const handleSkip = () => {
    if (isExiting) return
    setIsExiting(true)
    window.setTimeout(onComplete, 260)
  }

  return (
    <div
      className={`${styles.overlay} ${isExiting ? styles.overlayExiting : ""}`}
      onClick={handleSkip}
      role="status"
      aria-label="Starting C-CodeX AI"
    >
      <div className={styles.gridBackdrop} aria-hidden="true" />
      <div className={styles.ambientGlow} aria-hidden="true" />

      <div className={styles.hudCornerTL} aria-hidden="true" />
      <div className={styles.hudCornerTR} aria-hidden="true" />
      <div className={styles.hudCornerBL} aria-hidden="true" />
      <div className={styles.hudCornerBR} aria-hidden="true" />

      <div className={styles.centerStage}>
        <div className={styles.coreReactor}>
          <svg className={styles.outerRing} viewBox="0 0 180 180" fill="none" aria-hidden="true">
            <circle
              cx="90"
              cy="90"
              r="84"
              stroke="rgba(56, 189, 248, 0.28)"
              strokeWidth="1.2"
              strokeDasharray="6 6"
            />
            <circle
              cx="90"
              cy="90"
              r="76"
              stroke="rgba(96, 165, 250, 0.55)"
              strokeWidth="1.6"
              strokeDasharray="36 18 10 18"
              strokeLinecap="round"
            />
          </svg>

          <svg className={styles.innerRing} viewBox="0 0 140 140" fill="none" aria-hidden="true">
            <circle
              cx="70"
              cy="70"
              r="58"
              stroke="rgba(56, 189, 248, 0.72)"
              strokeWidth="2"
              strokeDasharray="24 22 8 22"
              strokeLinecap="round"
            />
          </svg>

          <div className={styles.scanBeam} aria-hidden="true" />

          <div className={styles.logoFrame}>
            <img className={styles.logoMark} src={cCodexLogo} alt="C-CodeX" />
          </div>
        </div>

        <div className={styles.brandBlock}>
          <div className={styles.brandTitle}>C-CodeX</div>
          <div className={styles.brandTag}>AI CODING AGENT · NEURAL ENGINE</div>
        </div>

        <div className={styles.telemetryBox}>
          <div className={styles.telemetryLine}>
            <span className={styles.telemetryDot} />
            <span className={styles.telemetryText}>{BOOT_STEPS[stepIndex]}</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} />
          </div>
        </div>
      </div>

      <div className={styles.skipHint}>Click anywhere to continue</div>
    </div>
  )
}
