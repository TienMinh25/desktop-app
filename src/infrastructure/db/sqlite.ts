import Database from "better-sqlite3"
import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { MIGRATIONS } from "./migrations"

export type Db = Database.Database

export function openDb(dbPath: string): Db {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new Database(dbPath)
  configureConnection(db)
  return db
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
export function migrate(db: Db, migrations: readonly string[] = MIGRATIONS): void {
  const current = userVersion(db)
  const latest = migrations.length
  if (current > latest) {
    throw new Error(`Local database is version ${current} but this app knows up to ${latest}. Install the newer app.`)
  }
  if (current === latest) return
  for (let version = current; version < latest; version++) {
    const rebuildProjectIds = migrations[version] === MIGRATIONS[2]
    if (rebuildProjectIds && db.inTransaction) {
      throw new Error("Project ID migration must run outside an existing transaction")
    }
    const foreignKeys = (db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys
    // PRAGMA foreign_keys is a no-op inside a transaction. Disable it first so
    // DROP TABLE sessions cannot cascade-delete messages and other children.
    if (rebuildProjectIds) db.exec("PRAGMA foreign_keys = OFF")
    try {
      db.transaction(() => {
        if (rebuildProjectIds) {
          // Execute each statement separately: Bun's SQLite exec can continue
          // past a CHECK failure in a multi-statement batch used by the tests.
          for (const statement of migrations[version]!.split(";").filter((sql) => sql.trim())) {
            db.prepare(statement).run()
          }
        } else {
          db.exec(migrations[version]!)
        }
        if (rebuildProjectIds && db.prepare("PRAGMA foreign_key_check").all().length > 0) {
          throw new Error("Project ID migration failed foreign_key_check")
        }
        db.exec(`PRAGMA user_version = ${version + 1}`)
      }).immediate()
    } finally {
      if (rebuildProjectIds) db.exec(`PRAGMA foreign_keys = ${foreignKeys ? "ON" : "OFF"}`)
    }
  }
}

export function userVersion(db: Db): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version
}
