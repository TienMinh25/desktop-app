import type { McpConnectorItem } from "../../../../../../../contracts/mcp-registry"

export interface ConnectorDraft {
  id?: number
  displayName: string
  transport: "stdio" | "http"
  url: string
  command: string
  // One argument per line
  args: string
  savedArgs?: string[]
  registryName?: string
  savedSecretNames: string[]
}

export const EMPTY_DRAFT: ConnectorDraft = { displayName: "", transport: "http", url: "", command: "", args: "", savedSecretNames: [] }

const PACKAGE_RUNNERS: Record<string, { command: string; flags: string[] }> = {
  npm: { command: "npx", flags: ["-y"] },
  pypi: { command: "uvx", flags: [] },
}

// Prefills the form from a registry card, the user reviews it before anything is saved
export function draftFromRegistry(item: McpConnectorItem): ConnectorDraft {
  const draft = { ...EMPTY_DRAFT, displayName: item.title.slice(0, 80).trim(), registryName: item.serverName }
  const pkg = /^([a-z]+):\/\/(.+)$/.exec(item.connectorUrl)
  const runner = pkg && Object.hasOwn(PACKAGE_RUNNERS, pkg[1]!) ? PACKAGE_RUNNERS[pkg[1]!] : undefined
  // An identifier starting with "-" would be read by the runner as an option
  if (runner && !pkg![2]!.startsWith("-")) {
    return { ...draft, transport: "stdio", command: runner.command, args: [...runner.flags, pkg![2]!].join("\n") }
  }
  // Without a remote or a package the registry mapper falls back to a web page, which is not an MCP endpoint
  const isWebPage = item.connectorUrl === item.repositoryUrl || item.connectorUrl.includes("/servers/")
  if (/^https?:\/\//.test(item.connectorUrl) && !isWebPage) return { ...draft, url: item.connectorUrl }
  return draft
}


// Blank lines inside the list are real empty arguments, trailing ones are a stray Enter
export function connectorArgs(text: string): string[] {
  const lines = text.replace(/\n+$/, "")
  return lines === "" ? [] : lines.split("\n")
}

export function connectorSecrets(
  rows: readonly { name: string; value: string }[],
  transport: ConnectorDraft["transport"],
  clearSaved: boolean,
): Record<string, string> | undefined {
  const entries = new Map<string, string>()
  const names = new Set<string>()
  for (const row of rows) {
    const name = row.name.trim()
    if (!name) {
      if (row.value) throw new Error("Enter a name for each secret value")
      continue
    }
    const key = transport === "http" ? name.toLowerCase() : name
    if (names.has(key)) throw new Error("Enter each secret name only once")
    names.add(key)
    entries.set(name, row.value)
  }
  return entries.size > 0 || clearSaved ? Object.fromEntries(entries) : undefined
}
