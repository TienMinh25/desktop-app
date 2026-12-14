import { describe, expect, mock, test } from "bun:test"

mock.module("electron", () => ({
  app: {},
  BrowserWindow: {},
  session: {},
  shell: {},
}))

const { compareSemver, normalizeSharePointFeedUrl, parseLatestYml } = await import(
  "../../src/desktop/main/sharepoint-updater"
)

describe("sharepoint-updater helpers", () => {
  test("parseLatestYml parses version, path, sha512 and releaseDate", () => {
    const raw = `
version: 1.2.5
files:
  - url: desktop-app-1.2.5-setup.exe
    sha512: abc123==
    size: 84000000
path: desktop-app-1.2.5-setup.exe
sha512: abc123==
releaseDate: '2026-12-10T02:00:00.000Z'
`
    expect(parseLatestYml(raw)).toEqual({
      version: "1.2.5",
      path: "desktop-app-1.2.5-setup.exe",
      sha512: "abc123==",
      releaseDate: "2026-12-10T02:00:00.000Z",
    })
  })

  test("compareSemver compares versions accurately", () => {
    expect(compareSemver("1.2.0", "1.0.0")).toBeGreaterThan(0)
    expect(compareSemver("v1.0.10", "1.0.9")).toBeGreaterThan(0)
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0)
    expect(compareSemver("1.0.0", "1.1.0")).toBeLessThan(0)
  })

  test("normalizeSharePointFeedUrl converts AllItems.aspx?id=... links into direct folder URLs", () => {
    const viewUrl =
      "https://cmcglobalcompany.sharepoint.com/sites/CMCGlobal/DuAnCMCG/Forms/AllItems.aspx?id=%2Fsites%2FCMCGlobal%2FDuAnCMCG%2F2026%2FB%E1%BA%A3n%20Build%20SIT&viewid=123&share=abc"
    expect(normalizeSharePointFeedUrl(viewUrl)).toBe(
      "https://cmcglobalcompany.sharepoint.com/sites/CMCGlobal/DuAnCMCG/2026/B%E1%BA%A3n%20Build%20SIT",
    )
    expect(
      normalizeSharePointFeedUrl(
        "https://cmcglobalcompany.sharepoint.com/sites/CMCGlobal/DuAnCMCG/2026/SIT/",
      ),
    ).toBe("https://cmcglobalcompany.sharepoint.com/sites/CMCGlobal/DuAnCMCG/2026/SIT")
  })
})
