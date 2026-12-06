import Database from "better-sqlite3"
import { existsSync, mkdirSync, renameSync } from "node:fs"
import { dirname, join } from "node:path"
import { MIGRATIONS } from "./migrations"

export type Db = Database.Database

// One DB per machine (one employee per machine by company policy), in ~/.ccodex/db unless CCODEX_DB_PATH says otherwise
export function openDb(dbPath: string): Db {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new Database(dbPath)
  configureConnection(db)
  return db
}

// Older builds kept the DB files directly in ~/.ccodex. Moves them once, the main file last,
// so a crash midway leaves the old DB in place and the next start finishes the move.
export function moveLegacyDbFiles(fromDirectory: string, toDirectory: string, fileName = "ccodex.db"): void {
  if (!existsSync(join(fromDirectory, fileName)) || existsSync(join(toDirectory, fileName))) return
  mkdirSync(toDirectory, { recursive: true })
  for (const name of ["backups", `${fileName}-wal`, `${fileName}-shm`, fileName]) {
    const from = join(fromDirectory, name)
    const to = join(toDirectory, name)
    if (existsSync(from) && !existsSync(to)) renameSync(from, to)
  }
}

export interface ConnectionOptions {
  synchronous?: "NORMAL" | "FULL"
}

// These pragmas hold per connection, so every process runs them on every open
// busy_timeout runs first so WAL acquisition waits instead of failing immediately
export function configureConnection(db: Db, options: ConnectionOptions = {}): void {
  const synchronous = options.synchronous ?? "NORMAL"
  if (synchronous !== "NORMAL" && synchronous !== "FULL") {
    throw new Error(`Unsupported SQLite synchronous mode: ${String(synchronous)}`)
  }
  db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = ${synchronous}; PRAGMA foreign_keys = ON;`)
}

// Only main calls this, once at startup before the harness opens the DB
// user_version is a number stored in the SQLite file header: 0 = new file, N = schema version N
// Each migration and its user_version bump commit together, so a crash never leaves a half applied version
export function migrate(db: Db, backupDirectory?: string, migrations: readonly string[] = MIGRATIONS): void {
  const current = userVersion(db)
  const latest = migrations.length
  if (current > latest) {
    throw new Error(`Local database is version ${current} but this app knows up to ${latest}. Install the newer app or restore a file from ${backupDirectory ?? "the backups folder"}.`)
  }
  if (current === latest) return
  if (current > 0 && backupDirectory) backupDb(db, backupDirectory, current)
  for (let version = current; version < latest; version++) {
    db.transaction(() => {
      db.exec(migrations[version]!)
      db.exec(`PRAGMA user_version = ${version + 1}`)
    }).immediate()
  }
}

export function userVersion(db: Db): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version
}

// Restoring this file is the way back, an older app cannot undo a newer schema
// shortcut: old backups are never pruned, add pruning if version bumps become frequent
export function backupDb(db: Db, backupDirectory: string, version: number, now = Date.now()): string {
  mkdirSync(backupDirectory, { recursive: true })
  const path = join(backupDirectory, `ccodex.v${version}.${now}.db`)
  db.prepare("VACUUM INTO ?").run(path)
  return path
}
