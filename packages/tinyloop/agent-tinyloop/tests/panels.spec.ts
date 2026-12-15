import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PlanRuns } from '../src/plan-runs.ts'
import { parseMetrics, ServerProbe, serverRoot } from '../src/server-status.ts'
import { computeWorkHours, RunFiles } from '../src/stats.ts'

const line = (value: unknown): string => `${JSON.stringify(value)}\n`

describe('RunFiles', () => {
  it('reads requests, context and prefix stability from the transcript, and keeps bodies', () => {
    const runs = mkdtempSync(join(tmpdir(), 'tl-runs-'))
    const files = new RunFiles(runs, 40)
    mkdirSync(files.dir('s1'), { recursive: true })
    writeFileSync(join(files.dir('s1'), 'transcript.jsonl'), [
      line({ type: 'request', time: '2026-12-14T10:00:00Z', prefix: 'b86f', messages: 3 }),
      line({ type: 'response', usage: { promptTokens: 900, cachedTokens: 0, completionTokens: 20 }, firstByteMs: 300, totalMs: 1300, toolCalls: [{}], finishReason: 'tool_calls', requestBytes: 2900 }),
      line({ type: 'tool', name: 'shell' }),
      line({ type: 'request', time: '2026-12-14T10:00:02Z', prefix: 'b86f', messages: 5 }),
      line({ type: 'response', usage: { promptTokens: 1000, cachedTokens: 851, completionTokens: 101 }, firstByteMs: 200, totalMs: 1200, toolCalls: [], finishReason: 'stop', requestBytes: 3300 }),
      line({ type: 'end' }),
    ].join(''))
    files.saveBody('s1', 2, '{"x":1}')

    const requests = files.requests('s1')
    expect(requests.map(r => [r.seq, r.promptTokens, r.toolCalls, r.hasBody])).toEqual([[1, 900, 1, false], [2, 1000, 0, true]])
    const stats = files.stats('s1')
    expect(stats.context).toEqual({ prompt: 1000, cached: 851, fresh: 149, output: 101 })
    expect(stats.prefixStableRequests).toBe(2)
    expect(stats.toolCalls).toBe(1)
    // 100 tokens after the first one, in one second of decode.
    expect(stats.lastDecodeTokS).toBe(100)
    expect(files.body('s1', 2)).toBe('{"x":1}')
    expect(files.startTokens()).toBe(900)
    expect(() => files.dir('../x')).toThrow(/unsafe/u)

    // A third request in flight: the context still shows the last answered one.
    writeFileSync(join(files.dir('s1'), 'transcript.jsonl'), line({ type: 'request', time: '2026-12-14T10:00:04Z', prefix: 'b86f', messages: 7 }), { flag: 'a' })
    const live = files.stats('s1')
    expect(live.requests).toBe(3)
    expect(live.context).toEqual({ prompt: 1000, cached: 851, fresh: 149, output: 101 })
    expect(live.lastDecodeTokS).toBe(100)
  })

  it('calculates per-day working hours with idle-gap splitting, midnight splits, and overlap merging', () => {
    const t = (y: number, m: number, d: number, hh: number, mm: number): number => new Date(y, m - 1, d, hh, mm, 0, 0).getTime()
    // Session 1 on 2026-12-14: 09:00..09:30 (30 min), idle gap (09:30..11:00 = 90 min > 15 min), 11:00..11:20 (20 min).
    // Session 2 overlaps Session 1 on 2026-12-14 (09:15..09:45 adds 15 min)
    // and crosses midnight 23:50..00:10 (+10 min on Dec 14, +10 min on Dec 15).
    const report = computeWorkHours(new Map([
      ['s1', [t(2026, 12, 14, 9, 0), t(2026, 12, 14, 9, 10), t(2026, 12, 14, 9, 20), t(2026, 12, 14, 9, 30), t(2026, 12, 14, 11, 0), t(2026, 12, 14, 11, 10), t(2026, 12, 14, 11, 20)]],
      ['s2', [t(2026, 12, 14, 9, 15), t(2026, 12, 14, 9, 30), t(2026, 12, 14, 9, 45), t(2026, 12, 14, 23, 50), t(2026, 12, 15, 0, 0), t(2026, 12, 15, 0, 10)]],
    ]))
    expect(report.idleGapMinutes).toBe(15)
    // Dec 15: 10 min; Dec 14: 45 min (09:00..09:45) + 20 min (11:00..11:20) + 10 min (23:50..00:00) = 75 min.
    expect(report.days).toEqual([
      { date: '2026-12-15', activeMs: 10 * 60_000, sessions: 1 },
      { date: '2026-12-14', activeMs: 75 * 60_000, sessions: 2 },
    ])
    expect(report.totalMs).toBe(85 * 60_000)

    // File-backed RunFiles.workHours reads timestamps from transcript.jsonl.
    const runs = mkdtempSync(join(tmpdir(), 'tl-workhours-'))
    const files = new RunFiles(runs, 40)
    mkdirSync(files.dir('s1'), { recursive: true })
    writeFileSync(join(files.dir('s1'), 'transcript.jsonl'), [
      line({ type: 'request', time: new Date(t(2026, 12, 14, 14, 0)).toISOString() }),
      line({ type: 'end', time: new Date(t(2026, 12, 14, 14, 10)).toISOString() }),
    ].join(''))
    const fromDisk = files.workHours(['s1', 'missing'])
    expect(fromDisk.totalMs).toBe(10 * 60_000)
    expect(fromDisk.days).toEqual([{ date: '2026-12-14', activeMs: 10 * 60_000, sessions: 1 }])
  })
})

describe('ServerProbe', () => {
  it('parses Prometheus text and reads only status endpoints with GET', async () => {
    expect(parseMetrics('# HELP x\nninfer_a 5\nninfer_b{k="v"} 2.5\n').get('ninfer_b')).toBe(2.5)
    expect(serverRoot('http://127.0.0.1:8080/v1/')).toBe('http://127.0.0.1:8080')
    const seen: string[] = []
    const fake: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString()
      seen.push(`${init?.method ?? 'GET'} ${url}`)
      const body = url.endsWith('/models')
        ? { data: [{ id: 'qwen4-35b-a3b', context_window: 131072 }] }
        : url.endsWith('/health')
          ? { status: 'ok', version: '0.25.0' }
          : url.endsWith('/slots') ? [{ is_processing: true, tokens_per_second: 231.4 }] : null
      const text = body === null
        ? 'ninfer_host_context_used_bytes 6391418880\nninfer_host_context_capacity_bytes 6442012672\nninfer_prompt_tokens_total 100\nninfer_prompt_tokens_cached_total 90\n'
        : JSON.stringify(body)
      return Promise.resolve(new Response(text, { status: 200 }))
    }
    const status = await new ServerProbe('ninfer', 'http://127.0.0.1:8080/v1', {}, fake).sample()
    expect(status).toMatchObject({
      online: true, address: '127.0.0.1:8080', model: 'qwen4-35b-a3b', contextWindow: 131072, version: '0.25.0',
      hostUsedBytes: 6391418880, busy: true, decodeTokS: 231, cachedShare: 0.9,
    })
    expect(seen.every(request => request.startsWith('GET '))).toBe(true)
  })
})

describe('PlanRuns', () => {
  it('follows the runner log, stops after the current step, and reads status.jsonl', () => {
    const data = mkdtempSync(join(tmpdir(), 'tl-plans-'))
    const runs = new PlanRuns(data)
    const abort = new AbortController()
    runs.start({
      id: 'r1', plan: 'demo', planFile: 'plan.yaml', repo: data, sessionId: 's1', model: 'm',
      steps: [{ id: 's1', title: 'First step', allowedPaths: ['a.txt'] }, { id: 's2', title: 'Second', allowedPaths: [] }],
      startedAt: new Date().toISOString(),
    }, abort)
    runs.log('r1', `created worktree ${join(data, '.tinyloop', 'worktrees', 'demo')} on tinyloop/demo`)
    runs.log('r1', 's1: First step')
    expect(runs.get('r1')).toMatchObject({ current: 's1', branch: 'tinyloop/demo' })
    expect(runs.stop('r1', true)).toBe(true)
    expect(abort.signal.aborted).toBe(false)
    runs.log('r1', 's1: ok 1234567890 (3 turns, 5 s)')
    expect(abort.signal.aborted).toBe(true)
    expect(runs.get('r1')?.current).toBeNull()

    const runDir = join(data, 'run')
    mkdirSync(runDir)
    writeFileSync(join(runDir, 'status.jsonl'), line({ step: 's1', result: 'ok', repairs: 1, turns: 3, prompt_tokens: 3000, cached_tokens: 2500, completion_tokens: 200, seconds: 5, commit: 'abc1234def' }))
    runs.finish('r1', { exitCode: 1, runDir, worktree: null, aborted: true })
    const [view] = runs.list()
    expect(view).toMatchObject({ state: 'stopped', results: [{ step: 's1', result: 'ok', repairs: 1, commit: 'abc1234def' }] })
    expect(view?.activity.map(a => a.kind)).toEqual(['log', 'step', 'result'])
    // A new registry over the same folder keeps the record.
    expect(new PlanRuns(data).list()[0]?.id).toBe('r1')
  })
})
