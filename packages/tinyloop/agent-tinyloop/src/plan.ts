/**
 * `/plan` in a TinyLoop session (TinyLoop G3.9): run a TinyLoop plan file with
 * the plan executor, as `tinyloop run` / `tinyloop step` does, and stream its
 * progress into the chat. Each plan step gets a fresh TinyLoop conversation in
 * the plan's git worktree; the chat's own conversation is not touched.
 * @module @deepseek-ai/dsh-agent-tinyloop/plan
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { TurnEngineRun } from '@deepseek-ai/dsh-agent-loop'
import type { TurnEndReason } from '@deepseek-ai/dsh-session'
import { BuiltinBackend } from 'tinyloop/src/backends/builtin.ts'
import { formatIssues, loadPlan } from 'tinyloop/src/executor/plan.ts'
import { runPlan } from 'tinyloop/src/executor/runner.ts'
import type { TurnConnection } from './connection.ts'
import type { PlanRuns } from './plan-runs.ts'

/** A parsed `/plan` command. */
export interface PlanCommand {
  readonly file: string
  /** Run only this step (`tinyloop step`). */
  readonly only?: string
}

const USAGE = 'Usage: `/plan <plan.yaml> [step-id]`. Runs a TinyLoop plan in its own git worktree, one fresh conversation per step.'

/**
 * Recognise `/plan <file> [step]` (also `/plan` alone, which prints the usage).
 * @param text - the user's input.
 * @returns the command, `'usage'` for a bare `/plan`, or undefined for any other text.
 */
export function parsePlanCommand(text: string): PlanCommand | 'usage' | undefined {
  const match = /^\/plan(?:\s+(?:"([^"]+)"|(\S+))(?:\s+(\S+))?)?\s*$/u.exec(text.trim())
  if (match === null) return undefined
  const file = match[1] ?? match[2]
  if (file === undefined) return 'usage'
  return match[3] === undefined ? { file } : { file, only: match[3] }
}

/**
 * Run a plan for one turn and stream its log as the assistant reply.
 * @param run - the turn being driven.
 * @param command - the parsed command.
 * @param connection - the session's route as TinyLoop config plus key.
 * @param workdir - the session's working folder; relative plan paths resolve here.
 * @returns how the turn ended.
 */
export async function runPlanTurn(
  run: TurnEngineRun,
  command: PlanCommand | 'usage',
  connection: TurnConnection,
  workdir: string,
  runs?: PlanRuns,
): Promise<TurnEndReason> {
  const step = run.beginStep()
  const attempt = step.attempt()
  const state = { open: false }
  const write = (text: string): void => {
    if (!state.open) {
      attempt.push({ type: 'block-start', index: 0, blockType: 'text' })
      state.open = true
    }
    attempt.push({ type: 'text-delta', index: 0, text })
  }
  let body = ''
  const say = (text: string): void => {
    body += text
    write(text)
  }
  try {
    if (command === 'usage') {
      say(USAGE)
    } else {
      const file = isAbsolute(command.file) ? command.file : resolve(workdir, command.file)
      if (!existsSync(file)) {
        say(`Plan file not found: \`${file}\`.\n\n${USAGE}`)
      } else {
        await execute(file, command.only, connection, run, say, runs)
      }
    }
    if (state.open) attempt.push({ type: 'block-end', index: 0, block: { type: 'text', text: body } })
    attempt.push({ type: 'finish', reason: { kind: 'stop' } })
    attempt.commit({ provider: run.selection.provider, model: run.selection.model })
  } catch (error) {
    attempt.fail()
    throw error
  } finally {
    step.end()
  }
  return { kind: 'completed' }
}

async function execute(
  file: string,
  only: string | undefined,
  connection: TurnConnection,
  run: TurnEngineRun,
  say: (text: string) => void,
  runs?: PlanRuns,
): Promise<void> {
  const { plan, issues } = loadPlan(file)
  if (issues.length > 0) say(`\`\`\`\n${formatIssues(issues)}\n\`\`\`\n\n`)
  if (plan === null) {
    say('The plan has errors; nothing ran.')
    return
  }
  say(`**Plan "${plan.plan}"**: ${only === undefined ? `${plan.steps.length} steps` : `step ${only}`}, repository \`${plan.repo}\`, `
    + `model ${connection.config.model}.\n\n`)
  // The Plans screen can stop the run too; the turn's own stop still works.
  const abort = new AbortController()
  const signal = AbortSignal.any([run.signal, abort.signal])
  const startedAt = Date.now()
  const id = `${new Date(startedAt).toISOString()}-${plan.plan}`
  const repo = resolve(plan.repo)
  runs?.start({
    id,
    plan: plan.plan,
    planFile: file,
    repo,
    sessionId: run.agent.id,
    model: connection.config.model,
    steps: plan.steps.filter(s => only === undefined || s.id === only)
      .map(s => ({ id: s.id, title: s.title, allowedPaths: s.allowed_paths })),
    startedAt: new Date(startedAt).toISOString(),
  }, abort)
  const findRunDir = (): void => {
    const root = join(repo, '.tinyloop', 'runs')
    if (runs === undefined || !existsSync(root)) return
    const dir = readdirSync(root)
      .filter(name => name.endsWith(`-${plan.plan}`))
      .map(name => join(root, name))
      .filter(path => statSync(path).mtimeMs >= startedAt - 2000)
      .sort()
      .at(-1)
    if (dir !== undefined) runs.setRunDir(id, dir)
  }
  const describe = (args: unknown): string => {
    const a = (args ?? {}) as Record<string, unknown>
    const pick = a.path ?? a.command ?? a.pattern ?? a.query
    return typeof pick === 'string' ? pick : JSON.stringify(a).slice(0, 160)
  }
  const backend = new BuiltinBackend(connection.config, {
    onToolCall: (name, args) => { runs?.tool(id, name, describe(args)) },
  }, undefined, connection.connection)
  let summary: Awaited<ReturnType<typeof runPlan>>
  try {
    summary = await runPlan({
      plan,
      config: connection.config,
      backend,
      signal,
      log: (line: string) => {
        say(`- ${line}\n`)
        runs?.log(id, line)
        findRunDir()
      },
      ...only === undefined ? {} : { only },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    runs?.finish(id, { exitCode: null, runDir: null, worktree: null, aborted: signal.aborted, error: message })
    throw error
  }
  runs?.finish(id, { exitCode: summary.exitCode, runDir: summary.runDir, worktree: summary.worktree, aborted: signal.aborted })
  run.signal.throwIfAborted()
  if (abort.signal.aborted) say('\nStopped from the Plans screen.\n')
  const status = join(summary.runDir, 'STATUS.md')
  say(`\nExit code ${summary.exitCode} (${summary.exitCode === 0 ? 'all steps ok' : summary.exitCode === 2 ? 'a step failed' : 'run error'}).`
    + ` Worktree \`${summary.worktree}\`.\n`)
  if (existsSync(status)) say(`\n---\n\n${readFileSync(status, 'utf8')}`)
}
