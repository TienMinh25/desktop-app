import type { McpConnection } from "../../../../../../../contracts/mcp-connections"
import styles from "../CustomizePanel.module.scss"
import rowStyles from "../lsp/LanguageServersTabView.module.scss"

interface MyConnectorsViewProps {
  // null while the saved list is loading
  connections: McpConnection[] | null
  error: string | null
  searchQuery: string
  isSaving: boolean
  onToggle: (connection: McpConnection, enabled: boolean) => void
  onEdit: (connection: McpConnection) => void
  onRemove: (connection: McpConnection) => void
}

const target = (connection: McpConnection) =>
  connection.transport === "http" ? connection.url ?? "" : [connection.command, ...(connection.args ?? [])].join(" ")

export function MyConnectorsView({ connections, error, searchQuery, isSaving, onToggle, onEdit, onRemove }: MyConnectorsViewProps) {
  const query = searchQuery.trim().toLowerCase()
  const visible = connections?.filter((item) => `${item.displayName} ${target(item)}`.toLowerCase().includes(query))

  return (
    <div className={rowStyles.page}>
      {error && <p className={rowStyles.errorMessage} role="alert">{error}</p>}
      {!visible ? (!error && <p className={rowStyles.message}>Loading your connectors…</p>) : visible.length === 0 ? (
        <div className={styles.skillsNoticeCard}>
          <h3 className={styles.skillsNoticeTitle}>{query ? "No matching connectors" : "No connectors added yet"}</h3>
          <p className={styles.skillsNoticeText}>Switch to Discover to browse MCP connectors or click &quot;+ Add&quot; to add a custom connector.</p>
        </div>
      ) : (
        <section className={rowStyles.serverSection} aria-label="Your connectors">
          {visible.map((item) => (
            <article key={item.id} className={rowStyles.serverRow}>
              <div className={`${rowStyles.serverMain} ${styles.connectorRowMain}`}>
                <div className={rowStyles.serverInfo}>
                  <div className={rowStyles.serverTitleLine}>
                    <h4>{item.displayName}</h4>
                    <span className={`${rowStyles.status} ${item.enabled ? rowStyles.statusReady : rowStyles.statusQuiet}`}>{item.enabled ? "Enabled" : "Disabled"}</span>
                  </div>
                  <p>{item.transport === "http" ? "Remote URL" : "Local command"} <span aria-hidden="true">·</span> tools start with mcp_{item.name}_</p>
                  <p className={rowStyles.executablePath} title={target(item)}>{target(item)}</p>
                  {item.secretNames.length > 0 && <p className={rowStyles.description}>Saved secrets: {item.secretNames.join(", ")}</p>}
                </div>
                <div className={rowStyles.serverActions}>
                  <button className={rowStyles.textButton} type="button" aria-label={`Edit ${item.displayName}`} onClick={() => onEdit(item)} disabled={isSaving}>Edit</button>
                  <button className={rowStyles.textButtonDanger} type="button" aria-label={`Remove ${item.displayName}`} onClick={() => onRemove(item)} disabled={isSaving}>Remove</button>
                  <label className={rowStyles.toggleLabel}>
                    <span className={rowStyles.toggleText}>{item.enabled ? "On" : "Off"}</span>
                    <span className={rowStyles.switchControl}>
                      <input className={rowStyles.switchInput} type="checkbox" role="switch" checked={item.enabled} disabled={isSaving} onChange={(event) => onToggle(item, event.target.checked)} aria-label={`Enable ${item.displayName}`} />
                      <span className={rowStyles.switchTrack} aria-hidden="true"><span className={rowStyles.switchThumb} /></span>
                    </span>
                  </label>
                </div>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  )
}
