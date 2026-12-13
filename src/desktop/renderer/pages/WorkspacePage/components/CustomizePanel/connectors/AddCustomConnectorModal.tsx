import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { McpConnectionInputSchema, type McpConnectionInput } from "../../../../../../../contracts/mcp-connections"
import { CloseIcon } from "../../../../../assets/icons"
import styles from "../CustomizePanel.module.scss"
import { connectorArgs, connectorSecrets, type ConnectorDraft } from "./connector-draft"

interface AddCustomConnectorModalProps {
  draft: ConnectorDraft
  onClose: () => void
  // Rejects with a message to show in the form
  onSave: (input: McpConnectionInput) => Promise<void>
}

export function AddCustomConnectorModal({ draft, onClose, onSave }: AddCustomConnectorModalProps) {
  const [displayName, setDisplayName] = useState(draft.displayName)
  const [transport, setTransport] = useState(draft.transport)
  const [url, setUrl] = useState(draft.url)
  const [command, setCommand] = useState(draft.command)
  const [args, setArgs] = useState(draft.args)
  const [secrets, setSecrets] = useState<Array<{ name: string; value: string }>>([])
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [clearSaved, setClearSaved] = useState(false)
  const saving = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    // showModal() picks the close button, start on the name field instead
    element?.querySelector("input")?.focus()
    return () => element?.close()
  }, [])

  function close() {
    if (!saving.current) onClose()
  }

  const secretLabel = transport === "http" ? "Header" : "Environment variable"

  function updateSecret(index: number, patch: Partial<{ name: string; value: string }>) {
    setSecrets((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving.current) return
    let secretValues: Record<string, string> | undefined
    try {
      secretValues = connectorSecrets(secrets, transport, clearSaved)
    } catch (error) {
      setError((current) => error instanceof Error ? error.message : current)
      return
    }
    const shared = {
      ...(draft.id !== undefined ? { id: draft.id } : {}),
      ...(draft.registryName ? { registryName: draft.registryName } : {}),
      ...(secretValues !== undefined ? { secrets: secretValues } : {}),
      displayName,
    }
    const parsed = McpConnectionInputSchema.safeParse(
      transport === "http"
        ? { ...shared, transport, url: url.trim() }
        : { ...shared, transport, command, args: args === draft.args && draft.savedArgs ? draft.savedArgs : connectorArgs(args) },
    )
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      setError(issue ? `${issue.path.join(".")}: ${issue.message}` : "Check the values and try again.")
      return
    }
    setError(null)
    saving.current = true
    setIsSaving(true)
    try {
      await onSave(parsed.data)
    } catch (saveError) {
      setError(() => saveError instanceof Error ? saveError.message : "Could not save the connector")
    } finally {
      saving.current = false
      setIsSaving(() => false)
    }
  }

  const canSave = displayName.trim() && (transport === "http" ? url.trim() : command.trim())

  return (
    <dialog ref={dialog} className={styles.connectorDialog} aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <form className={styles.modalCard} onSubmit={(e) => void submit(e)}>
        <div className={styles.modalHeader}>
          <h2 id={titleId} className={styles.modalTitle}>{draft.id === undefined ? "Add connector" : "Edit connector"}</h2>
          <button type="button" className={styles.modalCloseBtn} aria-label="Close modal" onClick={close} disabled={isSaving}>
            <CloseIcon size={16} />
          </button>
        </div>

        <fieldset className={styles.connectorFields} disabled={isSaving}>
          <p className={styles.modalLead}>
            Connect C-Codex to your data and tools.{" "}
            <a href="https://modelcontextprotocol.io" target="_blank" rel="noreferrer">
              Learn more about connectors
            </a>
            .
          </p>

          <div className={styles.formGroup}>
            <input className={styles.modalInput} placeholder="Name" aria-label="Name" value={displayName} maxLength={80} onChange={(e) => setDisplayName(e.target.value)} />
            <p className={styles.fieldHint}>Shown in the connectors list.</p>
          </div>

          <div className={styles.tabsGroup} role="group" aria-label="Connector type">
            {(["http", "stdio"] as const).map((value) => (
              <button key={value} type="button" aria-pressed={transport === value} className={`${styles.tabButton} ${transport === value ? styles.activeTab : ""}`} disabled={isSaving} onClick={() => {
                if (value === transport) return
                setTransport(value)
                setSecrets([])
              }}>
                {value === "http" ? "Remote URL" : "Local command"}
              </button>
            ))}
          </div>

          {transport === "http" ? (
            <div className={styles.formGroup}>
              <input className={styles.modalInput} placeholder="MCP server URL" aria-label="MCP server URL" value={url} onChange={(e) => setUrl(e.target.value)} />
              <p className={styles.fieldHint}>The HTTPS address where the server accepts MCP requests, for example https://mcp.example.com/mcp.</p>
            </div>
          ) : (
            <div className={styles.formGroup}>
              <input className={styles.modalInput} placeholder="Command, for example npx" aria-label="Command" value={command} onChange={(e) => setCommand(e.target.value)} />
              <textarea className={`${styles.modalInput} ${styles.modalTextarea}`} placeholder={"Arguments, one per line"} aria-label="Arguments, one per line" rows={3} value={args} onChange={(e) => setArgs(e.target.value)} />
              <p className={styles.fieldHint}>Runs on this device with your user account. Do not put tokens in arguments, use environment variables below.</p>
            </div>
          )}

          <div className={styles.formGroup}>
            {secrets.map((row, index) => (
              <div key={index} className={styles.secretRow}>
                <input className={styles.modalInput} placeholder={`${secretLabel} name`} aria-label={`${secretLabel} name`} value={row.name} onChange={(e) => updateSecret(index, { name: e.target.value })} />
                <input className={styles.modalInput} type="password" autoComplete="off" placeholder="Value" aria-label={`${secretLabel} value`} value={row.value} onChange={(e) => updateSecret(index, { value: e.target.value })} />
                <button type="button" className={styles.modalCloseBtn} aria-label={`Remove ${secretLabel.toLowerCase()}`} onClick={() => setSecrets((current) => current.filter((_, i) => i !== index))}>
                  <CloseIcon size={14} />
                </button>
              </div>
            ))}
            <button type="button" className={`${styles.cancelBtn} ${styles.addSecretBtn}`} onClick={() => setSecrets((current) => [...current, { name: "", value: "" }])}>
              Add {secretLabel.toLowerCase()}
            </button>
            {draft.savedSecretNames.length > 0 && (
              <label className={styles.clearSecrets}>
                <input type="checkbox" checked={clearSaved} disabled={isSaving} onChange={(event) => setClearSaved(event.target.checked)} />
                Remove saved secrets
              </label>
            )}
            <p className={styles.fieldHint}>
              {draft.savedSecretNames.length
                ? `Saved: ${draft.savedSecretNames.join(", ")}. New values replace all saved values.`
                : "Values are stored encrypted on this device."}
            </p>
          </div>

          <p className={styles.modalDisclaimer}>
            Only use connectors from developers you trust. C-Codex does not control which tools developers make available and cannot verify that they will work as intended or that they won&apos;t change.
          </p>

        </fieldset>
        {error && <p className={styles.modalError} role="alert">{error}</p>}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.cancelBtn} onClick={close} disabled={isSaving}>Cancel</button>
          <button type="submit" className={styles.continueBtn} disabled={!canSave || isSaving}>{isSaving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </dialog>
  )
}
