import { describe, expect, it } from 'vitest'
import { changedRange, diffSquares, parseDiff, splitRows } from '../src/client/diff.ts'

const SAMPLE = [
  'diff --git a/a.ts b/a.ts',
  'index 1111111..2222222 100644',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -3,4 +3,5 @@ function main() {',
  ' const a = 1',
  '-const b = computeValue(a)',
  '+const b = computeTotal(a)',
  '+const c = b * 2',
  ' ',
  ' return b',
  '@@ -20,2 +21,2 @@',
  '-old tail',
  '+new tail',
  ' end',
  '',
].join('\n')

describe('parseDiff', () => {
  it('numbers old and new lines and counts hidden lines between hunks', () => {
    const parsed = parseDiff(SAMPLE)
    expect(parsed.added).toBe(3)
    expect(parsed.removed).toBe(2)
    expect(parsed.hunks).toHaveLength(2)
    const [first, second] = parsed.hunks
    expect(first?.hiddenBefore).toBe(2)
    expect(first?.header).toBe('function main() {')
    expect(first?.lines.map(line => [line.kind, line.oldNo, line.newNo])).toEqual([
      ['context', 3, 3], ['del', 4, null], ['add', null, 4], ['add', null, 5], ['context', 5, 6], ['context', 6, 7],
    ])
    expect(second?.hiddenBefore).toBe(13)
  })

  it('marks the changed word of paired lines', () => {
    const del = parseDiff(SAMPLE).hunks[0]!.lines[1]!
    expect(del.text.slice(...del.changed!)).toBe('computeValue')
  })

  it('pairs removed and added lines side by side', () => {
    const rows = splitRows(parseDiff(SAMPLE).hunks[0]!.lines)
    expect(rows.map(row => [row.left?.kind ?? null, row.right?.kind ?? null])).toEqual([
      ['context', 'context'], ['del', 'add'], [null, 'add'], ['context', 'context'], ['context', 'context'],
    ])
  })

  it('reports binary files', () => {
    expect(parseDiff('diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n').binary).toBe(true)
  })
})

describe('helpers', () => {
  it('skips word highlight for unrelated lines', () => {
    expect(changedRange('alpha', 'zzzzz')).toBeNull()
  })

  it('draws GitHub five squares', () => {
    expect(diffSquares(10, 0)).toEqual({ add: 5, del: 0, none: 0 })
    expect(diffSquares(1, 1)).toEqual({ add: 1, del: 1, none: 3 })
    expect(diffSquares(100, 1)).toEqual({ add: 4, del: 1, none: 0 })
  })
})
