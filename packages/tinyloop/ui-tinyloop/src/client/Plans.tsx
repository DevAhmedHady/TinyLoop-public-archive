/** Plans screen: plan runs started with /plan, their steps from status.jsonl, and live activity. */

import { useEffect, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { TinyLoopPlanCheck, TinyLoopPlanRun, TinyLoopStepResult } from '../types.ts'
import { useCell, type Panels } from './data.ts'
import { clock, percent, since, tildePath, timeOfDay, tokens } from './format.ts'
import type { DeskData } from './desk.ts'
import { OpenPlanFile, PlanCheckResult, type SidebarInjected } from './Sidebar.tsx'
import css from './tl.module.css'

/** Registration share. */
export interface PlansInjected {
  panels: Panels
  desk: DeskData
  openSession: (sessionId: string) => void
  workspaces: SidebarInjected['workspaces']
  startChat: SidebarInjected['startChat']
}

type PageProps = PropsRuntime<'main'> & InjectFace<PlansInjected>

/**
 * Sidebar glyph of the Plans panel.
 * @param props - requested size.
 * @returns the icon.
 */
export function PlansIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4 6l1 1 2-2M4 12l1 1 2-2" />
      <circle cx="5" cy="18" r="1.2" />
    </svg>
  )
}

/** Trailing mark on the Plans row while a run is going. */
export function PlansMark({ panels }: PropsRuntime<'sidebar.panellist.trailing'> & InjectFace<{ panels: Panels }>) {
  const running = useCell(panels.overview)?.plans.some(plan => plan.state === 'running') ?? false
  return running ? <span className={`${css.dot} ${css.dotBusy}`} aria-hidden="true" /> : null
}

/** Latest result per step (a re-run replaces the earlier line). */
function latest(results: readonly TinyLoopStepResult[]): Map<string, TinyLoopStepResult> {
  const out = new Map<string, TinyLoopStepResult>()
  for (const result of results) out.set(result.step, result)
  return out
}

function elapsed(run: TinyLoopPlanRun, now: number): number {
  return run.endedAt === null ? since(run.startedAt, now) : (new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000
}

function statePill(run: TinyLoopPlanRun) {
  if (run.state === 'running') {
    return <span className={`${css.pill} ${css.pillOrange}`}><span className={`${css.dot} ${css.dotBusy}`} />{run.current === null ? 'Starting' : `Running step ${run.current}`}{run.stopAfterStep ? ' · stopping after it' : ''}</span>
  }
  if (run.state === 'ok') return <span className={`${css.pill} ${css.pillGreen}`}>All steps ok</span>
  if (run.state === 'stopped') return <span className={css.pill}>Stopped</span>
  return <span className={`${css.pill} ${css.pillRed}`}>{run.state === 'error' ? 'Error' : 'Needs Claude'}</span>
}

function stepStatus(run: TinyLoopPlanRun, id: string, result: TinyLoopStepResult | undefined) {
  if (run.current === id && run.state === 'running') return <span className={css.shine}>running</span>
  if (result === undefined) return <span className={css.dim}>waiting</span>
  if (result.result === 'ok' || result.result === 'already_done') return <span className={css.green}>✓ {result.result === 'ok' ? 'ok' : 'done'}</span>
  if (result.result === 'skipped') return <span className={css.dim}>skipped</span>
  return <span className={css.red}>{result.result.replace(/_/gu, ' ')}</span>
}

/**
 * The Plans main panel.
 * @param props - panel data and navigation.
 * @returns the page.
 */
export function PlansPage({ panels, desk, openSession, workspaces, startChat }: PageProps) {
  const plans = useCell(panels.overview)?.plans ?? []
  const picked = useCell(desk.selectedPlan)
  const [now, setNow] = useState(Date.now())
  const run = plans.find(plan => plan.id === picked) ?? plans.find(plan => plan.state === 'running') ?? plans[0]
  useEffect(() => {
    if (run?.state !== 'running') return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [run?.state])

  // The run list lives in the sidebar's Plans section (Chat Redesign).
  return (
    <div className={css.plans}>
      {run === undefined
        ? (
          <div className={css.empty}>
            <p>
              Plan runs started with <span className={css.mono}>/plan path/to/plan.yaml</span> show up here,
              with each step's result, tokens and commit.
            </p>
            <div style={{ maxWidth: 420, margin: '12px auto 0', textAlign: 'left' }}><OpenPlanFile desk={desk} workspaces={workspaces} startChat={startChat} /></div>
          </div>
        )
        : <PlanDetail run={run} now={now} panels={panels} desk={desk} openSession={openSession} />}
    </div>
  )
}

/**
 * Show paths inside the run's worktree relative to it.
 * @param text - activity text.
 * @param worktree - the run's worktree, when known.
 * @returns the text with the worktree prefix removed.
 */
function inWorktree(text: string, worktree: string | null): string {
  if (worktree === null) return text
  const root = worktree.replace(/[\\/]+$/u, '')
  const variants = [root, root.replaceAll('/', '\\'), root.replaceAll('\\', '/')]
  let out = text
  for (const prefix of variants) out = out.split(`${prefix}\\`).join('').split(`${prefix}/`).join('')
  return out
}

/** Props of one run's detail. */
interface PlanDetailProps {
  run: TinyLoopPlanRun
  now: number
  panels: Panels
  desk: DeskData
  openSession: (id: string) => void
}

function PlanDetail({ run, now, panels, desk, openSession }: PlanDetailProps) {
  const [check, setCheck] = useState<TinyLoopPlanCheck | string | null>(null)
  useEffect(() => { setCheck(null) }, [run.id])
  const results = latest(run.results)
  const done = run.steps.filter(step => results.get(step.id)?.result === 'ok' || results.get(step.id)?.result === 'already_done').length
  const repairs = run.results.reduce((n, r) => n + r.repairs, 0)
  const repaired = [...results.values()].filter(r => r.repairs > 0)
  const repairNote = repaired.length === 0
    ? 'none needed'
    : repaired.slice(0, 2).map(r => `step ${r.step}, ${r.result === 'ok' ? 'passed on retry' : 'still failing'}`).join('; ') + (repaired.length > 2 ? '…' : '')
  const prompt = run.results.reduce((n, r) => n + r.promptTokens, 0)
  const cached = run.results.reduce((n, r) => n + r.cachedTokens, 0)
  const spent = elapsed(run, now)
  const finished = run.results.filter(r => r.result === 'ok')
  const perStep = finished.length === 0 ? null : finished.reduce((n, r) => n + r.seconds, 0) / finished.length
  const left = run.state === 'running' && perStep !== null ? perStep * Math.max(0, run.steps.length - done) : null
  const current = run.current === null ? undefined : run.steps.find(step => step.id === run.current)
  const currentStart = [...run.activity].reverse().find(line => line.kind === 'step')
  const log = currentStart === undefined ? run.activity.slice(-14) : run.activity.slice(run.activity.indexOf(currentStart)).slice(-14)

  return (
    <div>
      <div className={css.planHead}>
        <div className={css.grow}>
          <div className={css.planTitle}>{run.planFile.split(/[\\/]/u).at(-1)}</div>
          <div className={css.planSub}>{tildePath(run.worktree ?? run.repo)}{run.branch !== null ? ` · ⎇ ${run.branch}` : ''}</div>
        </div>
        {statePill(run)}
        <button type="button" className={css.button} onClick={() => { setCheck('Checking…'); void desk.checkPlan(run.planFile).then(setCheck) }}>Check plan</button>
        <button type="button" className={css.button} onClick={() => { openSession(run.sessionId) }}>Open chat</button>
        {run.state === 'running' && (
          <>
            <button type="button" className={css.button} disabled={run.stopAfterStep} onClick={() => { void panels.stopPlan(run.id, true) }}>Stop after step</button>
            <button type="button" className={css.button} onClick={() => { void panels.stopPlan(run.id, false) }}>Stop now</button>
          </>
        )}
      </div>
      {check !== null && <div style={{ marginBottom: 12 }}><PlanCheckResult check={check} /></div>}
      <div className={css.stats}>
        <div className={css.stat}>
          <span className={css.statLabel}>Progress</span>
          <span className={css.statValue}>{done} <small>of {run.steps.length} ok</small></span>
          <div className={css.bar}><div className={css.barFill} style={{ width: `${run.steps.length === 0 ? 0 : (done / run.steps.length) * 100}%` }} /></div>
        </div>
        <div className={css.stat}>
          <span className={css.statLabel}>Elapsed</span>
          <span className={css.statValue}>{clock(spent)}</span>
          <span className={css.statNote}>{left !== null ? `about ${clock(left)} left` : run.endedAt !== null ? `ended ${timeOfDay(run.endedAt)}` : ' '}</span>
        </div>
        <div className={css.stat}>
          <span className={css.statLabel}>Prompt tokens</span>
          <span className={css.statValue}>{tokens(prompt)}</span>
          <span className={css.statNote}>{prompt === 0 ? ' ' : `${percent(cached / prompt)} from cache`}</span>
        </div>
        <div className={css.stat}>
          <span className={css.statLabel}>Repairs</span>
          <span className={css.statValue}>{repairs}</span>
          <span className={css.statNote}>{repairNote}</span>
        </div>
      </div>
      <div className={css.card} style={{ marginBottom: 16 }}>
        <table className={css.table}>
          <thead>
            <tr>
              <th>Step</th><th>Title</th><th>Status</th>
              <th className={css.num}>Turns</th><th className={css.num}>Tokens</th><th className={css.num}>Time</th><th>Commit</th>
            </tr>
          </thead>
          <tbody>
            {run.steps.map((step) => {
              const result = results.get(step.id)
              return (
                <tr key={step.id} data-active={run.current === step.id ? '' : undefined}>
                  <td className={css.mono}>{step.id}</td>
                  <td style={{ whiteSpace: 'normal' }}>{step.title}</td>
                  <td>{stepStatus(run, step.id, result)}</td>
                  <td className={css.num}>{result?.turns ?? '–'}</td>
                  <td className={css.num}>{result === undefined ? '–' : tokens(result.promptTokens + result.completionTokens)}</td>
                  <td className={css.num}>{result === undefined ? '–' : clock(result.seconds)}</td>
                  <td className={css.mono} style={{ color: 'var(--tl-link)' }} title={result?.commit ?? undefined}>{result?.commit?.slice(0, 7) ?? (result?.error ? <span className={css.red} title={result.error}>error</span> : '–')}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {log.length > 0 && (
        <div className={css.card}>
          <div className={css.cardHead}>
            <span className={css.grow} style={{ fontWeight: 650 }}>{current === undefined ? 'Activity' : `${current.id} · ${current.title}`}</span>
            {current !== undefined && current.allowedPaths.length > 0 && <span className={`${css.mono} ${css.dim}`}>{current.allowedPaths.join('  ')}</span>}
          </div>
          <div className={css.cardBody}>
            <div className={css.log}>
              {log.map((line, i) => (
                <div key={i} className={css.logLine}>
                  <span className={css.dim}>{timeOfDay(line.time)}</span>
                  <span>{line.kind}</span>
                  <span title={line.text}>{inWorktree(line.text, run.worktree)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {run.error !== null && <div className={css.warn} style={{ marginTop: 10 }}><span>⚠</span><span>{run.error}</span></div>}
    </div>
  )
}
