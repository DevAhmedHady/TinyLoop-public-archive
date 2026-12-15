import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { changedFiles, fileDiff, recordBaseline, revertFiles } from '../src/changes.ts'
import { TinyLoopHub } from '../src/hub.ts'
import { RunFiles } from '../src/stats.ts'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'tl-chg-'))

/** A transcript line the way the engine writes a successful write/edit call. */
function toolLine(name: string, path: string): string {
  return `${JSON.stringify({ type: 'tool', name, arguments: JSON.stringify({ path }), isError: false })}\n`
}

describe('changes outside a git repository (recorded originals)', () => {
  it('counts, diffs and reverts against the file as it was before the chat', async () => {
    const work = tmp()
    const run = tmp()
    const transcript = join(run, 'transcript.jsonl')
    writeFileSync(join(work, 'a.txt'), 'one\ntwo\nthree\n')
    // The engine keeps originals just before write/edit run.
    recordBaseline(transcript, work, 'a.txt')
    recordBaseline(transcript, work, join(work, 'new.txt'))
    writeFileSync(join(work, 'a.txt'), 'one\nTWO\nthree\nfour\n')
    writeFileSync(join(work, 'new.txt'), 'x\ny\n')
    // A later write keeps the first original.
    recordBaseline(transcript, work, 'a.txt')
    writeFileSync(transcript, toolLine('edit', 'a.txt') + toolLine('write', 'new.txt'))

    const files = await changedFiles(transcript, work)
    expect(files).toEqual([
      { path: 'a.txt', added: 2, removed: 1, status: 'modified' },
      { path: 'new.txt', added: 2, removed: 0, status: 'added' },
    ])
    const diff = await fileDiff(transcript, work, 'a.txt')
    expect(diff).toMatch(/^--- a\/a\.txt$/mu)
    expect(diff).toMatch(/^\+\+\+ b\/a\.txt$/mu)
    expect(diff).toMatch(/^-two$/mu)
    expect(diff).toMatch(/^\+TWO$/mu)

    expect(await revertFiles(transcript, work, ['a.txt', 'new.txt'])).toEqual(['a.txt', 'new.txt'])
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
    expect(existsSync(join(work, 'new.txt'))).toBe(false)
    expect((await changedFiles(transcript, work)).map(file => file.status)).toEqual(['unchanged', 'unchanged'])
  })

  it('ignores paths outside the working folder', () => {
    const work = tmp()
    const run = tmp()
    mkdirSync(join(work, 'sub'))
    recordBaseline(join(run, 'transcript.jsonl'), join(work, 'sub'), join(work, 'outside.txt'))
    expect(existsSync(join(run, 'baseline', 'index.json'))).toBe(false)
  })
})

describe('TinyLoopHub skip', () => {
  const hub = (): { h: TinyLoopHub; sent: string[] } => {
    const ctx = { logger: { info: () => undefined } } as unknown as Context
    const h = new TinyLoopHub(ctx, new RunFiles(tmp(), 0), { onChange: () => undefined } as never, 'ninfer', { onChange: () => undefined } as never, {} as never)
    const sent: string[] = []
    h.setMessenger((_id, text) => { sent.push(text); return Promise.resolve() })
    return { h, sent }
  }

  it('cancels the running call through the engine', async () => {
    const { h } = hub()
    const asked: string[] = []
    h.setSkipper('s1', (id) => { asked.push(id); return id === 'c1' })
    const result = await h.skipCall('s1', 'c1', 'running')
    expect(result.ok).toBe(true)
    expect(result.text).toMatch(/^Skipped/u)
    expect(asked).toEqual(['c1'])
  })

  it('marks an orphaned call (no turn runs) as skipped', async () => {
    const { h } = hub()
    expect(await h.skipCall('s2', 'c9', 'running')).toMatchObject({ ok: true, text: 'Marked as skipped.' })
    expect((await h.session('s2')).skippedCalls).toEqual(['c9'])
  })

  it('tells the agent to move past a failed call', async () => {
    const { h, sent } = hub()
    await h.skipCall('s3', 'c2', 'failed', 'npm test')
    expect(sent).toEqual([expect.stringMatching(/^Skip the failed call `npm test`: do not retry it\./u)])
    expect((await h.session('s3')).skippedCalls).toEqual(['c2'])
  })
})
