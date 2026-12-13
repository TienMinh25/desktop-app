// Myers O(ND) bisecting LCS matcher with linear memory and a work cap

export type Pair = [number, number]

export interface MatchResult {
  pairs: Pair[]
  // False when the work budget ran out, pairs stay valid and ordered
  exact: boolean
}

// Diagonal step cap before stopping a sub-problem
export const DEFAULT_MAX_WORK = 50_000_000
export const matchBudget = { maxWork: DEFAULT_MAX_WORK }

interface Ctx {
  A: Int32Array
  B: Int32Array
  v1: Int32Array
  v2: Int32Array
  out: Pair[]
  work: number
  maxWork: number
  exact: boolean
}

export function matchLinesDetailed(a: string[], b: string[], maxWork = matchBudget.maxWork): MatchResult {
  const n = a.length
  const m = b.length
  const head: Pair[] = []
  const tail: Pair[] = []

  // Trim common prefix and suffix before interning
  let lo = 0
  while (lo < n && lo < m && a[lo] === b[lo]) {
    head.push([lo, lo])
    lo++
  }
  let ea = n
  let eb = m
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) {
    ea--
    eb--
    tail.push([ea, eb])
  }
  tail.reverse()
  if (lo === ea || lo === eb) return { pairs: head.concat(tail), exact: true }

  // Intern remaining lines to ints and drop lines absent from either side
  const ids = new Map<string, number>()
  const idOf = (s: string) => {
    let id = ids.get(s)
    if (id === undefined) {
      id = ids.size
      ids.set(s, id)
    }
    return id
  }
  const rawA = new Int32Array(ea - lo)
  const rawB = new Int32Array(eb - lo)
  for (let i = lo; i < ea; i++) rawA[i - lo] = idOf(a[i]!)
  for (let j = lo; j < eb; j++) rawB[j - lo] = idOf(b[j]!)
  const inA = new Uint8Array(ids.size)
  const inB = new Uint8Array(ids.size)
  for (const id of rawA) inA[id] = 1
  for (const id of rawB) inB[id] = 1

  const keepA: number[] = []
  const keepB: number[] = []
  for (let i = 0; i < rawA.length; i++) if (inB[rawA[i]!]) keepA.push(i)
  for (let j = 0; j < rawB.length; j++) if (inA[rawB[j]!]) keepB.push(j)
  const A = Int32Array.from(keepA, (i) => rawA[i]!)
  const B = Int32Array.from(keepB, (j) => rawB[j]!)

  // Reuse one pair of bisect buffers across all recursive calls
  const half = ((A.length + B.length + 1) >> 1) + 2
  const ctx: Ctx = {
    A,
    B,
    v1: new Int32Array(2 * half + 2),
    v2: new Int32Array(2 * half + 2),
    out: [],
    work: 0,
    maxWork,
    exact: true,
  }
  solve(ctx, 0, A.length, 0, B.length)

  const mid: Pair[] = ctx.out.map(([i, j]) => [keepA[i]! + lo, keepB[j]! + lo])
  return { pairs: head.concat(mid, tail), exact: ctx.exact }
}

// Pairs [i, j] with a[i] === b[j], increasing in both
export function matchLines(a: string[], b: string[]): Pair[] {
  return matchLinesDetailed(a, b).pairs
}

function solve(c: Ctx, aLo: number, aHi: number, bLo: number, bHi: number): void {
  const { A, B, out } = c
  while (aLo < aHi && bLo < bHi && A[aLo] === B[bLo]) out.push([aLo++, bLo++])
  let suffix = 0
  while (aHi > aLo && bHi > bLo && A[aHi - 1] === B[bHi - 1]) {
    aHi--
    bHi--
    suffix++
  }

  if (aLo < aHi && bLo < bHi) {
    const split = bisect(c, aLo, aHi, bLo, bHi)
    if (split) {
      solve(c, aLo, aLo + split[0], bLo, bLo + split[1])
      solve(c, aLo + split[0], aHi, bLo + split[1], bHi)
    }
  }
  for (let t = 0; t < suffix; t++) out.push([aHi + t, bHi + t])
}

// Meet-in-the-middle Myers search returning a split point relative to aLo and bLo
function bisect(c: Ctx, aLo: number, aHi: number, bLo: number, bHi: number): Pair | null {
  if (c.work > c.maxWork) {
    c.exact = false
    return null
  }
  const { A, B, v1, v2 } = c
  const n = aHi - aLo
  const m = bHi - bLo
  const maxD = (n + m + 1) >> 1
  const off = maxD
  const len = 2 * maxD + 2
  v1.fill(-1, 0, len)
  v2.fill(-1, 0, len)
  v1[off + 1] = 0
  v2[off + 1] = 0
  const delta = n - m
  // Odd delta crosses during forward pass, even delta during reverse pass
  const front = (delta & 1) !== 0
  let k1s = 0
  let k1e = 0
  let k2s = 0
  let k2e = 0

  for (let d = 0; d < maxD; d++) {
    for (let k = -d + k1s; k <= d - k1e; k += 2) {
      const ko = off + k
      let x = k === -d || (k !== d && v1[ko - 1]! < v1[ko + 1]!) ? v1[ko + 1]! : v1[ko - 1]! + 1
      let y = x - k
      const x0 = x
      while (x < n && y < m && A[aLo + x] === B[bLo + y]) {
        x++
        y++
      }
      c.work += x - x0 + 1
      v1[ko] = x
      if (x > n) k1e += 2
      else if (y > m) k1s += 2
      else if (front) {
        const o2 = off + delta - k
        if (o2 >= 0 && o2 < len && v2[o2] !== -1 && x >= n - v2[o2]!) return [x, y]
      }
    }
    for (let k = -d + k2s; k <= d - k2e; k += 2) {
      const ko = off + k
      let x = k === -d || (k !== d && v2[ko - 1]! < v2[ko + 1]!) ? v2[ko + 1]! : v2[ko - 1]! + 1
      let y = x - k
      const x0 = x
      while (x < n && y < m && A[aHi - 1 - x] === B[bHi - 1 - y]) {
        x++
        y++
      }
      c.work += x - x0 + 1
      v2[ko] = x
      if (x > n) k2e += 2
      else if (y > m) k2s += 2
      else if (!front) {
        const o1 = off + delta - k
        if (o1 >= 0 && o1 < len && v1[o1] !== -1) {
          const fx = v1[o1]!
          if (fx >= n - x) return [fx, fx - (o1 - off)]
        }
      }
    }
    if (c.work > c.maxWork) {
      c.exact = false
      return null
    }
  }
  return null
}
