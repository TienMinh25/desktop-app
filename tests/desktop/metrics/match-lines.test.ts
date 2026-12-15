import { expect, test } from "bun:test"
import { DEFAULT_MAX_WORK, matchBudget, matchLinesDetailed, type Pair } from "../../../src/desktop/main/metrics/match-lines"

function lcsLength(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    const row = dp[i]!
    const next = dp[i + 1]!
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? next[j + 1]! + 1 : Math.max(next[j]!, row[j + 1]!)
    }
  }
  return dp[0]![0]!
}

function check(a: string[], b: string[]): void {
  const { pairs, exact } = matchLinesDetailed(a, b)
  expect(exact).toBe(true)
  let pi = -1
  let pj = -1
  for (const [i, j] of pairs) {
    expect(i > pi && j > pj).toBe(true)
    expect(a[i]).toBe(b[j])
    pi = i
    pj = j
  }
  expect(pairs).toHaveLength(lcsLength(a, b))
}

function makeRng(initialSeed: number): (k: number) => number {
  let seed = initialSeed
  return (k: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % k
  }
}

test("matchLinesDetailed matches brute-force LCS on fixed edge cases", () => {
  const s = (x: string) => x.split("")
  check([], [])
  check(s("abc"), [])
  check([], s("abc"))
  check(s("abc"), s("abc"))
  check(s("ABCD"), s("ACXD"))
  check(s("abcabba"), s("cbabac"))
  check(s("xxxx"), s("yyyy"))
  check(s("}}}}}"), s("}x}y}"))
})

test("matchLinesDetailed matches brute-force LCS on 20000 random small-alphabet cases", () => {
  const rnd = makeRng(12345)
  for (let t = 0; t < 20_000; t++) {
    const alpha = 1 + rnd(8)
    const a = Array.from({ length: rnd(25) }, () => String(rnd(alpha)))
    const b = Array.from({ length: rnd(25) }, () => String(rnd(alpha)))
    check(a, b)
  }
})

test("matchLinesDetailed matches brute-force LCS on 3000 random edited-file cases", () => {
  const rnd = makeRng(54321)
  for (let t = 0; t < 3_000; t++) {
    const base = Array.from({ length: 5 + rnd(120) }, (_, i) => `line ${rnd(40)}-${i % 7}`)
    const edited = base.filter(() => rnd(6) !== 0)
    for (let e = rnd(8); e > 0; e--) edited.splice(rnd(edited.length + 1), 0, `new ${rnd(1000)}`)
    check(base, edited)
  }
})

test("matchLinesDetailed stays valid and flags inexact when work budget runs out", () => {
  const bigA = Array.from({ length: 4000 }, (_, i) => String(i % 3))
  const bigB = Array.from({ length: 4000 }, (_, i) => String((i * 2 + (i >> 3)) % 3))
  const cut = matchLinesDetailed(bigA, bigB, 1000)
  expect(cut.exact).toBe(false)
  let pi = -1
  let pj = -1
  for (const [i, j] of cut.pairs as Pair[]) {
    expect(i > pi && j > pj).toBe(true)
    expect(bigA[i]).toBe(bigB[j])
    pi = i
    pj = j
  }
})

test("matchLinesDetailed handles 50k lines with scattered edits", () => {
  const big = Array.from({ length: 50_000 }, (_, i) => `l${i}`)
  const edit = big.filter((_, i) => i % 100 !== 0)
  for (let i = 0; i < 250; i++) edit.splice(i * 190, 0, `n${i}`)
  const r = matchLinesDetailed(big, edit)
  expect(r.exact).toBe(true)
  expect(r.pairs).toHaveLength(49_500)
})

test("matchLinesDetailed uses matchBudget.maxWork by default", () => {
  const bigA = Array.from({ length: 200 }, (_, i) => String(i % 3))
  const bigB = Array.from({ length: 200 }, (_, i) => String((i * 2 + (i >> 2)) % 3))
  expect(matchBudget.maxWork).toBe(DEFAULT_MAX_WORK)
  const prev = matchBudget.maxWork
  matchBudget.maxWork = 10
  try {
    expect(matchLinesDetailed(bigA, bigB).exact).toBe(false)
  } finally {
    matchBudget.maxWork = prev
  }
})
