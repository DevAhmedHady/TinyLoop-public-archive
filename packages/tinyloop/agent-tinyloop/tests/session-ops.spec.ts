import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_CONFIG } from 'tinyloop/src/config.ts'
import { createSession } from 'tinyloop/src/loop.ts'
import { todoHintFor } from '../src/engine-turn.ts'
import { TinyLoopHub } from '../src/hub.ts'
import { readContextUsage, SubSessions, writeContextUsage } from '../src/session-ops.ts'
import { RunFiles } from '../src/stats.ts'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'tl-ops-'))

describe('todoHintFor', () => {
  it('asks for an updated checklist when the user adds work to an open list', () => {
    const hint = todoHintFor([{ title: 'Write parser', status: 'done' }, { title: 'Add tests', status: 'in_progress' }], false, 'agent')
    expect(hint).toMatch(/Current checklist:\n- \[done\] Write parser\n- \[in_progress\] Add tests/u)
    expect(hint).toMatch(/adds requirements or actions, first call todo\(items\) with the updated full list/u)
  })

  it('explains todo in a new chat, and says nothing in read-only modes', () => {
    expect(todoHintFor([], true, 'agent')).toMatch(/call todo\(items\) first/u)
    expect(todoHintFor([], false, 'agent')).toBe('')
    expect(todoHintFor([{ title: 'x', status: 'pending' }], false, 'plan')).toBe('')
  })
})

describe('context meter', () => {
  it('records size, window, threshold and compactions', () => {
    const runDir = tmp()
    const loop = createSession({ config: { ...DEFAULT_CONFIG }, workdir: runDir, runDir, transcriptFile: null })
    loop.conversation.addUser('hello '.repeat(400))
    const limits = { maxTurns: 0, tokenBudget: 100_000, wallClockS: 60, contextWindow: 131_072 }
    const first = writeContextUsage(runDir, loop, limits)
    expect(first.window).toBe(100_000)
    // Pi: compact when within reserveTokens (16,384) of the window; keep the last 20,000 tokens.
    expect(first.threshold).toBe(100_000 - 16_384)
    expect(first.keepRecent).toBe(20_000)
    expect(first.tokens).toBeGreaterThan(600)
    expect(first.compactions).toBe(0)
    writeContextUsage(runDir, loop, limits, { reason: 'threshold', beforeMessages: 9, beforeTokens: 90_000, afterTokens: 21_000, summarized: 6, kept: 3, summary: 's' })
    const read = readContextUsage(runDir)
    expect(read?.compactions).toBe(1)
    expect(read?.lastCompact).toMatchObject({ reason: 'threshold', before: 90_000, after: 21_000 })
  })
})

describe('SubSessions', () => {
  it('persists parent links', () => {
    const dir = tmp()
    new SubSessions(dir).link('child-1', 'parent', 'Run the plan')
    const again = new SubSessions(dir)
    expect(again.parentOf('child-1')).toBe('parent')
    expect(again.childrenOf('parent').map(child => child.title)).toEqual(['Run the plan'])
    expect(again.parentOf('parent')).toBeNull()
  })
})

describe('TinyLoopHub compaction requests', () => {
  const hub = (): TinyLoopHub => {
    const ctx = { logger: { info: () => undefined } } as unknown as Context
    const projects = { onChange: () => undefined } as never
    const planRuns = { onChange: () => undefined } as never
    return new TinyLoopHub(ctx, new RunFiles(tmp(), 0), planRuns, 'ninfer', projects, {} as never)
  }

  it('queues a compaction for a running turn, taken once before its next request', async () => {
    const h = hub()
    h.noteRunning('s1', true)
    expect(await h.requestCompact('s1')).toMatchObject({ ok: true, queued: true })
    expect(h.takeCompactRequest('s1')).toBe(true)
    expect(h.takeCompactRequest('s1')).toBe(false)
  })

  it('compacts an idle session at once', async () => {
    const h = hub()
    const seen: string[] = []
    h.setIdleCompactor((id) => {
      seen.push(id)
      return Promise.resolve({ ok: true, text: 'Compacted' })
    })
    expect(await h.requestCompact('s2')).toEqual({ ok: true, queued: false, text: 'Compacted' })
    expect(seen).toEqual(['s2'])
  })
})
