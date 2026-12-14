import { EnterKeyIcon, ShieldIcon, TerminalIcon } from "../../../../../assets/icons"
import styles from "../PromptBar.module.scss"

export interface ActivePermissionInfo {
  id: string
  tool: string
  action: string
  resource: string
  reason: string
}

interface PermissionDockProps {
  permission: ActivePermissionInfo
  onDeny: () => void
  onAllow: () => void
}

export function PermissionDock({ permission, onDeny, onAllow }: PermissionDockProps) {
  const toolLabel =
    permission.tool === "shell"
      ? "Terminal"
      : permission.tool.charAt(0).toUpperCase() + permission.tool.slice(1)

  return (
    <section className={styles.permissionDock} aria-live="polite">
      <div className={styles.permissionDockHeader}>
        <div className={styles.permissionDockToolRow}>
          <span className={styles.permissionDockToolIcon} aria-hidden="true">
            {permission.tool === "shell" ? <TerminalIcon size={15} /> : <ShieldIcon size={15} />}
          </span>
          <span className={styles.permissionDockToolName}>{toolLabel}</span>
        </div>
      </div>
      <div className={styles.permissionDockPrompt}>
        {permission.reason || `Allow ${permission.tool} to ${permission.action}?`}
      </div>
      {permission.resource && (
        <pre className={styles.permissionDockResource}>
          <code>{permission.resource}</code>
        </pre>
      )}
      <div className={styles.permissionDockActions}>
        <button type="button" className={styles.permissionDenyBtn} onClick={onDeny}>
          <span>Deny</span>
          <kbd className={styles.permissionKbd}>Esc</kbd>
        </button>
        <button type="button" className={styles.permissionAllowBtn} onClick={onAllow}>
          <span>Allow once</span>
          <kbd className={styles.permissionKbdPrimary} aria-hidden="true">
            <EnterKeyIcon size={11} />
          </kbd>
        </button>
      </div>
    </section>
  )
}
