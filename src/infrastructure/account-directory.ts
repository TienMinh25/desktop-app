import { homedir } from "node:os"
import { join } from "node:path"

const ACCOUNT_NAME = /^[a-z0-9_@-][a-z0-9._@-]*$/

// Each signed-in account keeps its own data in ~/.ccodex/<ldap>/: db/ccodex.db, settings.json, skills/
export function accountDirectory(username: string): string {
  const account = username.trim().toLowerCase()
  // The name becomes a folder, so nothing that could leave ~/.ccodex
  if (!ACCOUNT_NAME.test(account)) throw new Error(`Cannot store local data for account "${username}"`)
  return join(homedir(), ".ccodex", account)
}

export function accountDbPath(accountDir: string): string {
  return join(accountDir, "db", "ccodex.db")
}
