import { expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { accountDbPath, accountDirectory } from "../../src/infrastructure/account-directory"

test("each account gets its own folder under ~/.ccodex, case-insensitive", () => {
  expect(accountDirectory("vvtam")).toBe(join(homedir(), ".ccodex", "vvtam"))
  expect(accountDirectory(" NVBach ")).toBe(join(homedir(), ".ccodex", "nvbach"))
  expect(accountDbPath(accountDirectory("vvtam"))).toBe(join(homedir(), ".ccodex", "vvtam", "db", "ccodex.db"))
})

test("account names that could leave ~/.ccodex are rejected", () => {
  for (const name of ["..", ".", "../x", "a/b", "a\\b", "", "LDAP\\ntphat", ".hidden"]) {
    expect(() => accountDirectory(name)).toThrow("Cannot store local data")
  }
})
