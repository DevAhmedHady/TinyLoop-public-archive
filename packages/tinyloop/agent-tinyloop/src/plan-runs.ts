/**
 * Plan runs started from the app, for the Plans screen (TinyLoop GUI redesign).
 * Each run is recorded in `<dataDir>/plans.json` with where its files are; the
 * per-step results are read from the executor's own `status.jsonl`, the same
 * file `tinyloop status` renders. Live activity (step start, tool calls) is kept
 * in memory while the run is going.
 * @module @deepseek-ai/dsh-agent-tinyloop/plan-runs
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** A plan step as the plan file declares it. */
export interface PlanStepInfo {
  readonly id: string
  readonly title: string
  readonly allowedPaths: readonly string[]
}

/** One recorded run. */
export interface PlanRunEntry {
  readonly id: string
  readonly plan: string
  readonly planFile: string
  readonly repo: string
  readonly sessionId: string
  readonly model: string
  readonly steps: readonly PlanStepInfo[]
  readonly startedAt: string
  runDir: string | null
  worktree: string | null
  branch: string | null
  state: 'running' | 'ok' | 'failed' | 'stopped' | 'error'
  exitCode: number | null
  endedAt: string | null
  /** Step id being worked on. */
  current: string | null
  error: string | null
}

/** A step result as `status.jsonl` records it (subset). */
export interface PlanStepResult {
  readonly step: string
  readonly result: string
  readonly repairs: number
  readonly turns: number
  readonly promptTokens: number
  readonly cachedTokens: number
  readonly completionTokens: number
  readonly seconds: number
  readonly commit: string | null
  readonly error: string | null
  readonly time: string
}

/** One live activity line. */
export interface PlanActivity {
  readonly time: string
  readonly kind: string
  readonly text: string
}

/** Everything the Plans screen shows for one run. */
export interface PlanRunView extends Omit<PlanRunEntry, 'runDir'> {
  readonly runDir: string | null
  readonly results: readonly PlanStepResult[]
  readonly activity: readonly PlanActivity[]
  readonly stopAfterStep: boolean
}

const KEEP_RUNS = 50
const KEEP_ACTIVITY = 200

/** How a run ended. */
export interface FinishOutcome {
  readonly exitCode: number | null
  readonly runDir: string | null
  readonly worktree: string | null
  readonly aborted: boolean
  readonly error?: string
}

/** Registry of plan runs. */
export class PlanRuns {
  private readonly file: string
  private entries: PlanRunEntry[]
  private readonly activity = new Map<string, PlanActivity[]>()
  private readonly controllers = new Map<string, { abort: AbortController; stopAfterStep: boolean }>()
  private readonly listeners = new Set<() => void>()

  constructor(dataDir: string) {
    this.file = join(dataDir, 'plans.json')
    this.entries = this.load()
    // A run still marked running belongs to an app that closed during it.
    for (const entry of this.entries) {
      if (entry.state === 'running') {
        entry.state = 'stopped'
        entry.error ??= 'the app closed during the run'
      }
    }
  }

  /** Called after every change (the host pushes a refresh to the client). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  start(entry: Omit<PlanRunEntry, 'runDir' | 'worktree' | 'branch' | 'state' | 'exitCode' | 'endedAt' | 'current' | 'error'>, abort: AbortController): PlanRunEntry {
    const full: PlanRunEntry = { ...entry, runDir: null, worktree: null, branch: null, state: 'running', exitCode: null, endedAt: null, current: null, error: null }
    this.entries.unshift(full)
    this.entries = this.entries.slice(0, KEEP_RUNS)
    this.controllers.set(full.id, { abort, stopAfterStep: false })
    this.activity.set(full.id, [])
    this.changed()
    return full
  }

  /** Record a runner log line; recognises step starts and results. */
  log(id: string, line: string): void {
    const entry = this.get(id)
    if (entry === undefined) return
    // The runner logs "<id>: <title>" when a step starts and "<id>: <result> [commit] (N turns, M s)" when it ends.
    const done = /^(\S+): ([a-z_]+)\b.*\(\d+ turns, \d+ s\)$/u.exec(line)
    const start = done === null ? entry.steps.find(s => line === `${s.id}: ${s.title}`) : undefined
    const worktree = /^(?:created|reusing) worktree (.+?)(?: on (\S+))?$/u.exec(line)
    if (worktree !== null) {
      entry.worktree = worktree[1] ?? null
      entry.branch = worktree[2] ?? `tinyloop/${entry.plan}`
    }
    if (done !== null) {
      entry.current = null
      const control = this.controllers.get(id)
      if (control?.stopAfterStep === true) control.abort.abort()
    } else if (start !== undefined) {
      entry.current = start.id
    }
    this.push(id, done !== null ? 'result' : start !== undefined ? 'step' : 'log', line)
  }

  /** Record a tool call of the current step. */
  tool(id: string, name: string, summary: string): void {
    this.push(id, name, summary)
  }

  finish(id: string, outcome: FinishOutcome): void {
    const entry = this.get(id)
    if (entry === undefined) return
    entry.exitCode = outcome.exitCode
    entry.runDir = outcome.runDir
    entry.worktree = outcome.worktree ?? entry.worktree
    entry.endedAt = new Date().toISOString()
    entry.current = null
    entry.state = outcome.error !== undefined ? 'error' : outcome.aborted ? 'stopped' : outcome.exitCode === 0 ? 'ok' : 'failed'
    if (outcome.error !== undefined) entry.error = outcome.error
    this.controllers.delete(id)
    this.changed()
  }

  /** Stop now (the executor resets the current step), or after the current step finishes. */
  stop(id: string, afterStep: boolean): boolean {
    const control = this.controllers.get(id)
    if (control === undefined) return false
    if (afterStep && this.get(id)?.current !== null) control.stopAfterStep = true
    else control.abort.abort()
    this.changed()
    return true
  }

  list(): PlanRunView[] {
    return this.entries.map(entry => this.view(entry))
  }

  view(entry: PlanRunEntry): PlanRunView {
    return {
      ...entry,
      results: entry.runDir === null ? [] : readResults(entry.runDir),
      activity: this.activity.get(entry.id) ?? [],
      stopAfterStep: this.controllers.get(entry.id)?.stopAfterStep ?? false,
    }
  }

  get(id: string): PlanRunEntry | undefined {
    return this.entries.find(e => e.id === id)
  }

  /** Point a live run at its run folder as soon as the executor creates it. */
  setRunDir(id: string, runDir: string): void {
    const entry = this.get(id)
    if (entry !== undefined && entry.runDir !== runDir) {
      entry.runDir = runDir
      this.changed()
    }
  }

  private push(id: string, kind: string, text: string): void {
    const lines = this.activity.get(id) ?? []
    lines.push({ time: new Date().toISOString(), kind, text })
    if (lines.length > KEEP_ACTIVITY) lines.splice(0, lines.length - KEEP_ACTIVITY)
    this.activity.set(id, lines)
    this.changed()
  }

  private changed(): void {
    this.save()
    for (const listener of this.listeners) listener()
  }

  private load(): PlanRunEntry[] {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      return Array.isArray(parsed) ? parsed as PlanRunEntry[] : []
    } catch {
      return []
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = `${this.file}.${process.pid}.tmp`
    writeFileSync(temp, `${JSON.stringify(this.entries, null, 1)}\n`)
    renameSync(temp, this.file)
  }
}

/** A string field of a parsed record, else ''. */
function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Results recorded so far in a run folder's `status.jsonl`. */
export function readResults(runDir: string): PlanStepResult[] {
  const file = join(runDir, 'status.jsonl')
  if (!existsSync(file)) return []
  const out: PlanStepResult[] = []
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (raw.trim() === '') continue
    try {
      const r = JSON.parse(raw) as Record<string, unknown>
      out.push({
        step: str(r.step),
        result: str(r.result),
        repairs: Number(r.repairs ?? 0),
        turns: Number(r.turns ?? 0),
        promptTokens: Number(r.prompt_tokens ?? 0),
        cachedTokens: Number(r.cached_tokens ?? 0),
        completionTokens: Number(r.completion_tokens ?? 0),
        seconds: Number(r.seconds ?? 0),
        commit: typeof r.commit === 'string' ? r.commit : null,
        error: typeof r.error === 'string' ? r.error : null,
        time: str(r.time),
      })
    } catch { /* skip */ }
  }
  return out
}
