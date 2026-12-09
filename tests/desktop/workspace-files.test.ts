import { describe, expect, it } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { listWorkspaceEntries, searchWorkspaceFiles } from "../../src/desktop/main/workspace-files"

describe("searchWorkspaceFiles", () => {
  it("skips ignored directories such as node_modules and .git", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ccodex-ws-files-")))
    try {
      mkdirSync(join(dir, "src"), { recursive: true })
      mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true })
      mkdirSync(join(dir, ".git", "objects"), { recursive: true })
      writeFileSync(join(dir, "src", "config.ts"), "")
      writeFileSync(join(dir, "node_modules", "pkg", "config.ts"), "")
      writeFileSync(join(dir, ".git", "objects", "config.ts"), "")

      const results = await searchWorkspaceFiles(dir, "config")
      expect(results).toEqual([{ path: "src/config.ts", name: "config.ts", dir: "src" }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("ranks exact name matches and prefix name matches before substring, path, and fuzzy matches", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ccodex-ws-rank-")))
    try {
      mkdirSync(join(dir, "src", "app"), { recursive: true })
      mkdirSync(join(dir, "app", "nested"), { recursive: true })
      writeFileSync(join(dir, "src", "app", "app"), "")
      writeFileSync(join(dir, "src", "app", "app-config.ts"), "")
      writeFileSync(join(dir, "src", "app", "my-app.ts"), "")
      writeFileSync(join(dir, "app", "nested", "index.ts"), "")
      writeFileSync(join(dir, "src", "a_p_p.ts"), "")

      const results = await searchWorkspaceFiles(dir, "app")
      expect(results.map((item) => item.name)).toEqual([
        "app",
        "app-config.ts",
        "my-app.ts",
        "index.ts",
        "a_p_p.ts",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("respects the limit argument", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ccodex-ws-limit-")))
    try {
      for (let i = 0; i < 6; i += 1) {
        writeFileSync(join(dir, `item-${i}.ts`), "")
      }

      const results = await searchWorkspaceFiles(dir, "item", 3)
      expect(results).toHaveLength(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("returns [] for non-absolute, empty, or NUL-containing workspace paths", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ccodex-ws-invalid-")))
    try {
      writeFileSync(join(dir, "file.ts"), "")
      expect(await searchWorkspaceFiles("relative/workspace", "file")).toEqual([])
      expect(await searchWorkspaceFiles("", "file")).toEqual([])
      expect(await searchWorkspaceFiles(`${dir}\0extra`, "file")).toEqual([])
      expect(await searchWorkspaceFiles(null, "file")).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("listWorkspaceEntries", () => {
  it("lists files and sub-folders sorted by modified time from newest to oldest and supports opening sub-folders", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ccodex-ws-list-")))
    try {
      const folder = join(dir, "docs")
      const olderFile = join(dir, "older.md")
      const newerFile = join(dir, "newer.md")
      const nestedFile = join(folder, "guide.md")

      mkdirSync(folder, { recursive: true })
      mkdirSync(join(dir, "node_modules"), { recursive: true })
      writeFileSync(olderFile, "old")
      writeFileSync(newerFile, "new")
      writeFileSync(nestedFile, "guide")

      utimesSync(olderFile, 1000, 1000)
      utimesSync(folder, 2000, 2000)
      utimesSync(newerFile, 3000, 3000)

      const rootEntries = await listWorkspaceEntries(dir)
      expect(rootEntries.map((e) => ({ path: e.path, kind: e.kind }))).toEqual([
        { path: "newer.md", kind: "file" },
        { path: "older.md", kind: "file" },
        { path: "docs", kind: "folder" },
      ])

      const subEntries = await listWorkspaceEntries(dir, "docs")
      expect(subEntries.map((e) => ({ path: e.path, kind: e.kind }))).toEqual([
        { path: "docs/guide.md", kind: "file" },
      ])

      expect(await listWorkspaceEntries(dir, "../outside")).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
