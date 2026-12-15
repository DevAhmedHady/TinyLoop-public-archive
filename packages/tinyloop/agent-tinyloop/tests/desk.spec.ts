import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { Desk } from '../src/desk.ts'
import { PREFIX_SHA256 } from '../src/index.ts'

const limits = { maxTurns: 60, tokenBudget: 100000, wallClockS: 3600 }
const PLAN = `plan: demo
repo: ..
steps:
  - id: s01
    title: Add a file
    instructions: 'Create a.txt containing hello.'
    allowed_paths: [a.txt]
    verify: ['git status']
`

function desk(): Desk {
  return new Desk({} as Context, limits, '0.1.0')
}

describe('Desk', () => {
  it('reports branch, changed files and AGENTS.md of folders', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'tl-desk-'))
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
    writeFileSync(join(repo, 'AGENTS.md'), '# rules\n')
    writeFileSync(join(repo, 'b.txt'), 'x\n')
    const plain = mkdtempSync(join(tmpdir(), 'tl-desk-plain-'))
    const [inRepo, outside, missing] = await desk().folderInfo([repo, plain, join(plain, 'nope')])
    expect(inRepo).toMatchObject({ isRepo: true, branch: 'main', changed: 2, hasAgentsMd: true })
    expect(outside).toMatchObject({ exists: true, isRepo: false, changed: null, hasAgentsMd: false })
    expect(missing).toMatchObject({ exists: false })
  })

  it('checks plan files and finds them in the usual folders', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tl-desk-plans-'))
    execFileSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'plans'))
    writeFileSync(join(repo, 'plans', 'demo.yaml'), PLAN)
    writeFileSync(join(repo, 'broken.yaml'), 'plan: x\nsteps:\n  - id: s01\n')
    writeFileSync(join(repo, 'other.yaml'), 'name: not a plan\n')
    const d = desk()
    const ok = d.checkPlan(join(repo, 'plans', 'demo.yaml'))
    expect(ok.issues).toEqual([])
    expect(ok).toMatchObject({ ok: true, plan: 'demo', steps: 1 })
    const bad = d.checkPlan(join(repo, 'broken.yaml'))
    expect(bad.ok).toBe(false)
    expect(bad.issues.some(issue => issue.level === 'error')).toBe(true)
    const found = d.findPlans([repo]).map(plan => plan.file)
    expect(found).toContain(join(repo, 'plans', 'demo.yaml'))
    expect(found).toContain(join(repo, 'broken.yaml'))
    expect(found).not.toContain(join(repo, 'other.yaml'))
  })

  it('keeps the live output of the running shell call only', () => {
    const d = desk()
    d.shellStarted('s1', 'c1')
    d.shellOutput('s1', 'c1', 'one\r\n')
    d.shellOutput('s1', 'c1', 'two\n')
    expect(d.liveShell('s1')).toMatchObject({ callId: 'c1', text: 'one\ntwo\n' })
    d.shellEnded('s1', 'c2')
    expect(d.liveShell('s1')).not.toBeNull()
    d.shellEnded('s1', 'c1')
    expect(d.liveShell('s1')).toBeNull()
  })

  it('reports the engine facts without changing the prefix', () => {
    const info = desk().engineInfo(null)
    expect(info.tools.map(tool => tool.name)).toEqual([
      'read', 'write', 'edit', 'grep', 'glob', 'shell', 'list', 'fetch', 'todo', 'subagent', 'ask_user', 'new_session',
    ])
    expect(info).toMatchObject({ thinking: 'on', mode: 'agent', subagents: false, autoCompact: true, configSource: 'defaults', limits })
    if (process.platform === 'win32') expect(info.prefix).toBe(PREFIX_SHA256)
    expect(desk().engineInfo(null, false).thinkingField).toBe('none')
  })

  it('saves and reloads editable blocked-command overrides, thinking, mode, and subagents', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tl-desk-policy-'))
    const d1 = new Desk({} as Context, limits, '0.1.0', dataDir)
    d1.savePolicy({ disabled: ['git push'], extra: ['\\bcurl\\b', '  \\bcurl\\b  '] })
    d1.saveThinking('off')
    d1.saveMode('plan')
    d1.saveSubagents(true)
    expect(() => d1.savePolicy({ disabled: [], extra: ['[unclosed'] })).toThrow(/Invalid pattern/)

    const d2 = new Desk({} as Context, limits, '0.1.0', dataDir)
    expect(d2.policy()).toEqual({ disabled: ['git push'], extra: ['\\bcurl\\b'], thinking: 'off', mode: 'plan', subagents: true })
    const info = d2.engineInfo(null)
    expect(info.thinking).toBe('off')
    expect(info.mode).toBe('plan')
    expect(info.subagents).toBe(true)
    expect(info.blockedPolicy.builtIn.find(r => r.name === 'git push')?.enabled).toBe(false)
    expect(info.blockedPolicy.extra).toEqual(['\\bcurl\\b'])
    expect(info.blocked).not.toContain('git push')
    expect(info.blocked).toContain('\\bcurl\\b')
  })
})
