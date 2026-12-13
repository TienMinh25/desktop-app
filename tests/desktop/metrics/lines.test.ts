import { expect, test } from "bun:test"
import { countAnswerLines, hashLine, matchLines, normalizeFilePath, splitLines, stableId } from "../../../src/desktop/main/metrics/lines"

test("splitLines treats CRLF and trailing newlines as LF and nothing", () => {
  expect(splitLines("a\r\nb\r\n\n")).toEqual(["a", "b"])
  expect(splitLines("a\nb\n")).toHaveLength(2)
  expect(splitLines("")).toEqual([])
})

test("hashLine ignores indentation", () => expect(hashLine("  x = 1")).toBe(hashLine("x = 1")))

test("countAnswerLines skips blank lines", () => expect(countAnswerLines("a\n\n  \nb\nc")).toBe(3))

test("stableId is deterministic and a version 4 UUID", () => {
  expect(stableId("a", "b")).toBe(stableId("a", "b"))
  expect(stableId("a", "b")).not.toBe(stableId("ab"))
  expect(stableId("a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test("matchLines pairs the common lines in order", () => {
  expect(matchLines(["a", "b", "c"], ["a", "x", "c"])).toEqual([[0, 0], [2, 2]])
})

test("matchLines handles two 20k line files", () => {
  const a = Array.from({ length: 20_000 }, (_, i) => `line ${i}`)
  const b = [...a.slice(0, 10_000), "new", ...a.slice(10_000)]
  expect(matchLines(a, b)).toHaveLength(20_000)
})

test("normalizeFilePath makes Windows paths comparable with git paths", () => {
  expect(normalizeFilePath("C:\\Repo\\src\\a.ts", "win32")).toBe(normalizeFilePath("c:/Repo/src/a.ts", "win32"))
  expect(normalizeFilePath("/Users/an/src/A.ts", "darwin")).toBe("/Users/an/src/A.ts")
})
