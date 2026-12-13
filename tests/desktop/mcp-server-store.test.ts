import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { configureConnection, migrate, type Db } from "../../src/infrastructure/db/sqlite"
import { McpServerStore, type McpSecretCipher } from "../../src/desktop/main/mcp-server-store"

const FAKE_PREFIX = "ENC:"

function createFixture(options?: { failEncrypt?: () => boolean; failDecrypt?: () => boolean }) {
  const accountDir = mkdtempSync(join(tmpdir(), "ccodex-mcp-store-"))
  const dbPath = join(accountDir, "account.db")
  const rawDb = new Database(dbPath)
  const db = rawDb as unknown as Db
  configureConnection(db)
  migrate(db)

  const cipher: McpSecretCipher = {
    async encrypt(text: string): Promise<Buffer> {
      if (options?.failEncrypt?.()) throw new Error("encryption unavailable")
      return Buffer.from(`${FAKE_PREFIX}${Buffer.from(text, "utf8").toString("base64")}`, "utf8")
    },
    async decrypt(data: Buffer): Promise<string> {
      if (options?.failDecrypt?.()) throw new Error("decryption failed")
      const str = data.toString("utf8")
      if (!str.startsWith(FAKE_PREFIX)) throw new Error("corrupt ciphertext")
      return Buffer.from(str.slice(FAKE_PREFIX.length), "base64").toString("utf8")
    },
  }

  const store = new McpServerStore(db, accountDir, cipher, async () => "/opt/bin:/usr/bin")

  return {
    accountDir,
    db,
    store,
    cleanup() {
      rawDb.close()
      rmSync(accountDir, { recursive: true, force: true })
    },
  }
}

test("keeps secrets out of SQLite and list(), and injects PATH + secrets into harnessConfigs()", async () => {
  const fx = createFixture()
  try {
    const secretVal = "ghp_super_secret_token_123456"
    const saved = await fx.store.save({
      displayName: "GitHub__Prod",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      secrets: { GITHUB_TOKEN: secretVal },
      registryName: "io.github/github-mcp",
    }, async () => true)

    expect(saved).not.toBeNull()
    expect(saved).toHaveLength(1)
    expect(saved![0]).toMatchObject({
      displayName: "GitHub__Prod",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      secretNames: ["GITHUB_TOKEN"],
      enabled: true,
      registryName: "io.github/github-mcp",
    })
    expect(saved![0]!.name).not.toContain("__")
    expect(JSON.stringify(saved)).not.toContain(secretVal)

    // Verify secret value is completely absent from the database rows
    const rawRows = fx.db.prepare("SELECT * FROM mcp_servers").all()
    expect(JSON.stringify(rawRows)).not.toContain(secretVal)

    // Verify secrets file exists with mode 0600 on POSIX
    const secretsFile = join(fx.accountDir, "mcp-secrets.bin")
    if (process.platform !== "win32") {
      expect(statSync(secretsFile).mode & 0o777).toBe(0o600)
    }

    const configs = await fx.store.harnessConfigs()
    expect(configs).toEqual([{
      transport: "stdio",
      name: saved![0]!.name,
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { PATH: "/opt/bin:/usr/bin", GITHUB_TOKEN: secretVal },
    }])
  } finally {
    fx.cleanup()
  }
})

test("edit without secrets preserves saved secrets and name; changing URL/command requires re-entering secrets", async () => {
  const fx = createFixture()
  try {
    const created = await fx.store.save({
      displayName: "Jira Cloud",
      transport: "http",
      url: "https://mcp.jira.example.com/v1",
      secrets: { Authorization: "Bearer jira_secret_token_abc" },
    }, async () => true)
    const conn = created![0]!

    // Rename without changing URL or passing secrets -> keeps secrets and original name
    const renamed = await fx.store.save({
      id: conn.id,
      displayName: "Jira Renamed",
      transport: "http",
      url: "https://mcp.jira.example.com/v1",
    }, async () => true)
    expect(renamed![0]!.name).toBe(conn.name)
    expect(renamed![0]!.displayName).toBe("Jira Renamed")
    expect(renamed![0]!.secretNames).toEqual(["Authorization"])

    const configsAfterRename = await fx.store.harnessConfigs()
    expect(configsAfterRename).toEqual([{
      transport: "http",
      name: conn.name,
      url: "https://mcp.jira.example.com/v1",
      headers: { Authorization: "Bearer jira_secret_token_abc" },
    }])

    // Changing URL without re-entering secrets must fail
    await expect(fx.store.save({
      id: conn.id,
      displayName: "Jira Renamed",
      transport: "http",
      url: "https://evil.example.com/v1",
    }, async () => true)).rejects.toThrow("Enter the secret values again after changing the command or URL")

    // Re-entering secrets succeeds and replaces them
    const moved = await fx.store.save({
      id: conn.id,
      displayName: "Jira Renamed",
      transport: "http",
      url: "https://mcp2.jira.example.com/v1",
      secrets: { Authorization: "Bearer new_token_999999" },
    }, async () => true)
    expect(moved![0]!.name).toBe(conn.name)
    expect(await fx.store.harnessConfigs()).toEqual([{
      transport: "http",
      name: conn.name,
      url: "https://mcp2.jira.example.com/v1",
      headers: { Authorization: "Bearer new_token_999999" },
    }])
  } finally {
    fx.cleanup()
  }
})

test("duplicate display names get distinct names and never contain double underscores", async () => {
  const fx = createFixture()
  try {
    await fx.store.save({ displayName: "My__Server", transport: "http", url: "https://a.example.com" }, async () => true)
    await fx.store.save({ displayName: "My__Server", transport: "http", url: "https://b.example.com" }, async () => true)
    await fx.store.save({ displayName: "My__Server", transport: "http", url: "https://c.example.com" }, async () => true)

    const list = fx.store.list()
    const names = list.map((item) => item.name)
    expect(new Set(names).size).toBe(3)
    for (const name of names) {
      expect(name).toMatch(/^(?!.*__)[A-Za-z0-9_-]{1,32}$/)
    }
  } finally {
    fx.cleanup()
  }
})

test("cancelled stdio confirmation writes nothing; editing non-command fields does not re-prompt", async () => {
  const fx = createFixture()
  try {
    let confirmCalls = 0
    const cancelled = await fx.store.save({
      displayName: "Local Tool",
      transport: "stdio",
      command: "node",
      args: ["server.js"],
    }, async () => {
      confirmCalls += 1
      return false
    })
    expect(cancelled).toBeNull()
    expect(confirmCalls).toBe(1)
    expect(fx.store.list()).toEqual([])

    const created = await fx.store.save({
      displayName: "Local Tool",
      transport: "stdio",
      command: "node",
      args: ["server.js"],
    }, async () => {
      confirmCalls += 1
      return true
    })
    expect(confirmCalls).toBe(2)
    expect(created).toHaveLength(1)

    // Edit displayName only -> no confirmation prompt
    await fx.store.save({
      id: created![0]!.id,
      displayName: "Local Tool 2",
      transport: "stdio",
      command: "node",
      args: ["server.js"],
    }, async () => {
      confirmCalls += 1
      return false
    })
    expect(confirmCalls).toBe(2)

    // Edit args -> prompts again, cancel keeps old args
    const cancelledEdit = await fx.store.save({
      id: created![0]!.id,
      displayName: "Local Tool 2",
      transport: "stdio",
      command: "node",
      args: ["other.js"],
    }, async () => {
      confirmCalls += 1
      return false
    })
    expect(confirmCalls).toBe(3)
    expect(cancelledEdit).toBeNull()
    expect(fx.store.list()[0]!.args).toEqual(["server.js"])
  } finally {
    fx.cleanup()
  }
})

test("disabled server is excluded from harnessConfigs() and remove() cleans up secrets", async () => {
  const fx = createFixture()
  try {
    const list = await fx.store.save({
      displayName: "Docs",
      transport: "http",
      url: "https://docs.example.com/mcp",
      secrets: { "X-Api-Key": "secret_docs_key_123" },
    }, async () => true)
    const id = list![0]!.id

    const disabled = fx.store.setEnabled(id, false)
    expect(disabled[0]!.enabled).toBe(false)
    expect(await fx.store.harnessConfigs()).toEqual([])

    const reenabled = fx.store.setEnabled(id, true)
    expect(reenabled[0]!.enabled).toBe(true)
    expect(await fx.store.harnessConfigs()).toHaveLength(1)

    const afterRemove = await fx.store.remove(id)
    expect(afterRemove).toEqual([])
    expect(await fx.store.harnessConfigs()).toEqual([])
  } finally {
    fx.cleanup()
  }
})

test("rolls back a new row when secret encryption fails and fails safely on an unreadable secrets file", async () => {
  let shouldFailEncrypt = true
  const fx = createFixture({ failEncrypt: () => shouldFailEncrypt })
  try {
    await expect(fx.store.save({
      displayName: "Will Rollback",
      transport: "http",
      url: "https://rollback.example.com",
      secrets: { Authorization: "Bearer rollback_secret_123" },
    }, async () => true)).rejects.toThrow("encryption unavailable")
    expect(fx.store.list()).toEqual([])

    // Now save one server with secrets and one without secrets
    shouldFailEncrypt = false
    await fx.store.save({
      displayName: "With Secret",
      transport: "http",
      url: "https://secret.example.com",
      secrets: { Authorization: "Bearer secret_value_12345" },
    }, async () => true)
    await fx.store.save({
      displayName: "No Secret",
      transport: "http",
      url: "https://public.example.com",
    }, async () => true)

    // Corrupt mcp-secrets.bin: save must fail without overwriting it, and harnessConfigs skips only the secret-bearing server
    const secretsFile = join(fx.accountDir, "mcp-secrets.bin")
    writeFileSync(secretsFile, "corrupted-bytes")

    await expect(fx.store.save({
      displayName: "Another",
      transport: "http",
      url: "https://another.example.com",
      secrets: { Authorization: "Bearer another_secret_123" },
    }, async () => true)).rejects.toThrow("unreadable")
    expect(readFileSync(secretsFile, "utf8")).toBe("corrupted-bytes")

    const configs = await fx.store.harnessConfigs()
    expect(configs).toEqual([{
      transport: "http",
      name: "No_Secret",
      url: "https://public.example.com",
    }])
  } finally {
    fx.cleanup()
  }
})

test("reused SQLite row id clears stale secrets when a new secretless row takes its id", async () => {
  const fx = createFixture()
  try {
    const first = await fx.store.save({
      displayName: "First",
      transport: "http",
      url: "https://first.example.com",
      secrets: { Authorization: "Bearer stale_secret_12345" },
    }, async () => true)
    const id = first![0]!.id

    // Delete directly from DB without touching mcp-secrets.bin to simulate a stale entry for a reused id
    fx.db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id)

    const second = await fx.store.save({
      displayName: "Second",
      transport: "http",
      url: "https://second.example.com",
    }, async () => true)
    expect(second![0]!.id).toBe(id)

    // Verify stale secret was deleted from mcp-secrets.bin
    const rawFile = readFileSync(join(fx.accountDir, "mcp-secrets.bin"), "utf8")
    const decoded = Buffer.from(rawFile.slice(FAKE_PREFIX.length), "base64").toString("utf8")
    expect(decoded).not.toContain("stale_secret_12345")
  } finally {
    fx.cleanup()
  }
})

test("a queued edit cannot restore a command that changed without native confirmation", async () => {
  const fx = createFixture()
  try {
    const original = { displayName: "Local", transport: "stdio", command: "old", args: [] } as const
    const [saved] = (await fx.store.save({ ...original, args: [] }, async () => true))!
    const changed = fx.store.save({ ...original, id: saved!.id, command: "new", args: [] }, async () => true)
    await Promise.resolve()
    const stale = fx.store.save({ ...original, id: saved!.id, args: [] }, async () => {
      throw new Error("the stale edit did not initially require confirmation")
    })
    await expect(stale).rejects.toThrow("saved command changed")
    await changed
    expect(fx.store.list()[0]?.command).toBe("new")
  } finally {
    fx.cleanup()
  }
})

test("harness snapshots wait for matching destination and secret writes", async () => {
  let startEncryption!: () => void
  const encrypting = new Promise<void>((resolve) => { startEncryption = resolve })
  let releaseEncryption!: () => void
  const encryptionReleased = new Promise<void>((resolve) => { releaseEncryption = resolve })
  const fx = createFixture()
  try {
    const original = {
      displayName: "Remote", transport: "http" as const,
      url: "https://old.example/mcp", secrets: { Authorization: "old-token" },
    }
    const [saved] = (await fx.store.save(original, async () => true))!
    const store = new McpServerStore(fx.db, fx.accountDir, {
      async encrypt(data) {
        startEncryption()
        await encryptionReleased
        return Buffer.from(FAKE_PREFIX + Buffer.from(data).toString("base64"))
      },
      async decrypt(data) {
        return Buffer.from(data.toString().slice(FAKE_PREFIX.length), "base64").toString()
      },
    }, async () => "")
    const replacement = { url: "https://new.example/mcp", secrets: { Authorization: "new-token" } }
    const save = store.save({ ...original, id: saved!.id, ...replacement }, async () => true)
    await encrypting
    const snapshot = store.harnessConfigs()
    releaseEncryption()
    await save
    expect(await snapshot).toEqual([{
      name: saved!.name, transport: "http", url: replacement.url, headers: replacement.secrets,
    }])
  } finally {
    fx.cleanup()
  }
})

test("custom connector mutations reject unsupported stored transports", async () => {
  const fx = createFixture()
  try {
    fx.db.prepare("INSERT INTO mcp_servers (id, name, display_name, transport, config_json) VALUES (1, 'legacy', 'Legacy', 'sse', '{}')").run()
    const input = { id: 1, displayName: "Edited", transport: "http", url: "https://example.com" } as const
    await expect(fx.store.save(input, async () => true)).rejects.toThrow("not found")
    await expect(fx.store.remove(1)).rejects.toThrow("not found")
    expect(() => fx.store.setEnabled(1, false)).toThrow("not found")
    expect(fx.db.prepare("SELECT transport, enabled FROM mcp_servers WHERE id = 1").get()).toEqual({ transport: "sse", enabled: 1 })
  } finally {
    fx.cleanup()
  }
})

test("failed SQLite updates do not associate a replacement secret with the previous destination", async () => {
  const fx = createFixture()
  try {
    const original = {
      displayName: "Remote", transport: "http" as const,
      url: "https://old.example/mcp", secrets: { Authorization: "old-token" },
    }
    const [saved] = (await fx.store.save(original, async () => true))!
    fx.db.exec("CREATE TRIGGER reject_mcp_update BEFORE UPDATE ON mcp_servers BEGIN SELECT RAISE(ABORT, 'update rejected'); END")
    await expect(fx.store.save({
      ...original, id: saved!.id, url: "https://new.example/mcp", secrets: { Authorization: "new-token" },
    }, async () => true)).rejects.toThrow("update rejected")
    expect(await fx.store.harnessConfigs()).toEqual([{
      name: saved!.name, transport: "http", url: original.url, headers: original.secrets,
    }])
  } finally {
    fx.cleanup()
  }
})

test("clearing saved secrets removes the encrypted record and keeps the connector", async () => {
  const fx = createFixture()
  try {
    const original = {
      displayName: "Remote", transport: "http" as const,
      url: "https://example.com/mcp", secrets: { Authorization: "old-token" },
    }
    const [saved] = (await fx.store.save(original, async () => true))!
    await fx.store.save({ ...original, id: saved!.id, secrets: {} }, async () => true)
    expect(fx.store.list()[0]?.secretNames).toEqual([])
    expect(await fx.store.harnessConfigs()).toEqual([{ name: saved!.name, transport: "http", url: original.url }])
    const ciphertext = readFileSync(join(fx.accountDir, "mcp-secrets.bin"), "utf8")
    expect(JSON.parse(Buffer.from(ciphertext.slice(FAKE_PREFIX.length), "base64").toString())).toEqual({})
  } finally {
    fx.cleanup()
  }
})

test("a cleanup failure after replacement leaves only the new credentials active", async () => {
  let writes = 0
  const fx = createFixture({ failEncrypt: () => ++writes === 3 })
  try {
    const original = {
      displayName: "Remote", transport: "http" as const,
      url: "https://old.example/mcp", secrets: { Authorization: "old-token" },
    }
    const [saved] = (await fx.store.save(original, async () => true))!
    const replacement = { url: "https://new.example/mcp", secrets: { Authorization: "new-token" } }
    await fx.store.save({ ...original, ...replacement, id: saved!.id }, async () => true)
    expect(writes).toBe(3)
    expect(await fx.store.harnessConfigs()).toEqual([{
      name: saved!.name, transport: "http", url: replacement.url, headers: replacement.secrets,
    }])
  } finally {
    fx.cleanup()
  }
})
