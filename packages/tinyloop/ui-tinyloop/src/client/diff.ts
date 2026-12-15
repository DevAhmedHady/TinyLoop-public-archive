/**
 * Unified-diff parsing for the Changes view: hunks with old and new line
 * numbers, side-by-side pairing, and word-level change ranges (GitHub / VS Code style).
 * @module @deepseek-ai/dsh-client-ui-tinyloop/client/diff
 */

/** One line of a hunk. */
export interface DiffLine {
  readonly kind: 'context' | 'add' | 'del'
  readonly text: string
  /** Line number in the old file (context and del). */
  readonly oldNo: number | null
  /** Line number in the new file (context and add). */
  readonly newNo: number | null
  /** Changed part [start, end) against the paired line, for word-level highlight. */
  readonly changed?: readonly [number, number]
}

/** One `@@` hunk. */
export interface DiffHunk {
  readonly header: string
  readonly oldStart: number
  readonly newStart: number
  readonly lines: readonly DiffLine[]
  /** Unchanged lines hidden between the previous hunk (or the file start) and this one. */
  readonly hiddenBefore: number
}

/** A parsed file diff. */
export interface ParsedDiff {
  readonly hunks: readonly DiffHunk[]
  readonly binary: boolean
  readonly added: number
  readonly removed: number
}

/** One side-by-side row: left (old) and right (new) cells. */
export interface SplitRow {
  readonly left: DiffLine | null
  readonly right: DiffLine | null
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/u

/**
 * The changed middle of two similar lines (common prefix and suffix removed).
 * @returns the changed ranges in `a` and `b`, or null when the lines share too little to be worth it.
 */
export function changedRange(a: string, b: string): { a: [number, number]; b: [number, number] } | null {
  let start = 0
  const max = Math.min(a.length, b.length)
  while (start < max && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  // Snap to word edges so a highlight never starts or ends mid-word.
  while (start > 0 && /\w/u.test(a[start - 1] ?? '') && /\w/u.test(a[start] ?? '')) start--
  while (endA < a.length && /\w/u.test(a[endA] ?? '') && /\w/u.test(a[endA - 1] ?? '')) endA++
  while (endB < b.length && /\w/u.test(b[endB] ?? '') && /\w/u.test(b[endB - 1] ?? '')) endB++
  const shared = start + (a.length - endA)
  if (shared < Math.min(a.length, b.length) * 0.3) return null
  if (start === endA && start === endB) return null
  return { a: [start, endA], b: [start, endB] }
}

/** Pair a run of removed lines with the added lines after it and mark their changed words. */
function markPairs(dels: DiffLine[], adds: DiffLine[]): [DiffLine[], DiffLine[]] {
  const outDel = [...dels]
  const outAdd = [...adds]
  dels.forEach((del, i) => {
    const add = adds[i]
    if (add === undefined) return
    const range = changedRange(del.text, add.text)
    if (range === null) return
    outDel[i] = { ...del, changed: range.a }
    outAdd[i] = { ...add, changed: range.b }
  })
  return [outDel, outAdd]
}

/**
 * Parse one file's unified diff (`git diff` output).
 * @param text - the diff.
 * @returns hunks with line numbers and word ranges.
 */
export function parseDiff(text: string): ParsedDiff {
  const hunks: DiffHunk[] = []
  let binary = false
  let added = 0
  let removed = 0
  let current: { header: string; oldStart: number; newStart: number; lines: DiffLine[]; hiddenBefore: number } | null = null
  let oldNo = 0
  let newNo = 0
  let lastOldEnd = 1
  let dels: DiffLine[] = []
  let adds: DiffLine[] = []
  const flush = (): void => {
    if (current === null || (dels.length === 0 && adds.length === 0)) return
    const [d, a] = markPairs(dels, adds)
    current.lines.push(...d, ...a)
    dels = []
    adds = []
  }
  for (const raw of text.replace(/\r\n/gu, '\n').split('\n')) {
    const hunk = HUNK.exec(raw)
    if (hunk !== null) {
      flush()
      if (current !== null) hunks.push(current)
      const oldStart = Number(hunk[1])
      const newStart = Number(hunk[3])
      current = { header: (hunk[5] ?? '').trim(), oldStart, newStart, lines: [], hiddenBefore: Math.max(0, oldStart - lastOldEnd) }
      oldNo = oldStart
      newNo = newStart
      continue
    }
    if (raw.startsWith('Binary files ')) binary = true
    if (current === null) continue
    if (raw.startsWith('\\')) continue // "\ No newline at end of file"
    if (raw.startsWith('+')) {
      adds.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo: newNo++ })
      added++
    } else if (raw.startsWith('-')) {
      if (adds.length > 0) flush()
      dels.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++, newNo: null })
      removed++
    } else if (raw.startsWith(' ')) {
      // Context lines always start with a space (an empty one is " "); a bare "" is the end of the text.
      flush()
      current.lines.push({ kind: 'context', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ })
    }
    lastOldEnd = oldNo
  }
  flush()
  if (current !== null) hunks.push(current)
  return { hunks, binary, added, removed }
}

/**
 * Side-by-side rows of a hunk: context on both sides, removed lines left, added lines right, paired in order.
 * @param lines - the hunk's lines.
 * @returns rows.
 */
export function splitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  let dels: DiffLine[] = []
  let adds: DiffLine[] = []
  const flush = (): void => {
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k] ?? null, right: adds[k] ?? null })
    dels = []
    adds = []
  }
  for (const line of lines) {
    if (line.kind === 'context') {
      flush()
      rows.push({ left: line, right: line })
    } else if (line.kind === 'del') {
      // A removed line after added ones starts a new change block.
      if (adds.length > 0) flush()
      dels.push(line)
    } else {
      adds.push(line)
    }
  }
  flush()
  return rows
}

/** GitHub's five-square summary: how many squares are green, red and grey. */
export function diffSquares(added: number, removed: number): { add: number; del: number; none: number } {
  const total = added + removed
  if (total === 0) return { add: 0, del: 0, none: 5 }
  const scale = Math.min(5, total)
  let add = Math.round((added / total) * scale)
  let del = Math.round((removed / total) * scale)
  if (added > 0 && add === 0) add = 1
  if (removed > 0 && del === 0) del = 1
  while (add + del > 5) {
    if (add > del) add--
    else del--
  }
  return { add, del, none: 5 - add - del }
}
