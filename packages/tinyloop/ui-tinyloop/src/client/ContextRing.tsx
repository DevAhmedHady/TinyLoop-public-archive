/**
 * Composer controls on the right of the chat box: the context usage ring
 * (click: compact now; hover: usage details) and the Sub-session button
 * (start a new chat in this folder with a brief).
 * @module @deepseek-ai/dsh-client-ui-tinyloop/client/ContextRing
 */

import { useState } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TinyLoopContextUsage } from '../types.ts'
import { useSessionData, type Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import css from './redesign.module.css'

/** What the composer controls get injected. */
export interface ComposerInjected {
  readonly panels: Panels
  readonly desk: DeskData
  readonly sessionId: string
  /** Open a chat (the new sub-session). */
  readonly openSession: (sessionId: string) => void
}

const R = 8
const CIRC = 2 * Math.PI * R

function k(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 1000)}K`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}K`
  return String(tokens)
}

function level(usage: TinyLoopContextUsage): 'ok' | 'warn' | 'high' {
  if (usage.tokens >= usage.threshold) return 'high'
  if (usage.tokens >= usage.threshold * 0.75) return 'warn'
  return 'ok'
}

function clock(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * The context usage ring: share of the context window in use. Click compacts
 * now (before the next step when a turn runs); hover shows the details.
 * @param props - session and Host data.
 * @returns the ring, or nothing before the first TinyLoop response.
 */
export function ContextRing({ panels, sessionId }: InjectFace<ComposerInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const usage = data?.context ?? null
  if (data === null || !data.engine || usage === null) return null
  const share = usage.window > 0 ? Math.min(1, usage.tokens / usage.window) : 0
  const pct = Math.round(share * 100)
  const working = busy || usage.compacting || usage.pending
  const lvl = level(usage)
  const compact = () => {
    if (working) return
    setBusy(true)
    setMessage(null)
    void panels.compact(sessionId).then((result) => {
      setMessage(result === null ? 'The app could not reach the engine.' : result.text)
    }).finally(() => { setBusy(false) })
  }
  return (
    <span className={css.ctxWrap}>
      <button
        type="button"
        className={css.ctxRing}
        data-level={lvl}
        data-working={working ? 'true' : undefined}
        onClick={compact}
        aria-label={`Context ${pct}% used (${k(usage.tokens)} of ${k(usage.window)} tokens). Click to compact.`}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r={R} className={css.ctxTrack} />
          <circle
            cx="10" cy="10" r={R}
            className={css.ctxFill}
            strokeDasharray={`${(CIRC * share).toFixed(2)} ${CIRC.toFixed(2)}`}
            transform="rotate(-90 10 10)"
          />
        </svg>
        <span className={css.ctxPct}>{pct}%</span>
      </button>
      <span className={css.ctxPop} role="tooltip">
        <span className={css.ctxPopHead}>
          <span>Context window</span>
          <span className={css.ctxPopNum}>{pct}%</span>
        </span>
        <span className={css.ctxBar}>
          <span className={css.ctxBarFill} data-level={lvl} style={{ width: `${pct}%` }} />
          <span className={css.ctxBarMark} style={{ left: `${Math.round((usage.threshold / usage.window) * 100)}%` }} />
        </span>
        <span className={css.ctxRow}><span>Used</span><span>~{k(usage.tokens)} / {k(usage.window)} tokens</span></span>
        <span className={css.ctxRow}><span>Free</span><span>{k(Math.max(0, usage.window - usage.tokens))} tokens</span></span>
        <span className={css.ctxRow}>
          <span>Auto-compact</span>
          <span>{usage.autoCompact ? `on, at ${k(usage.threshold)}` : 'off (/autocompact on)'}</span>
        </span>
        <span className={css.ctxRow}><span>Kept verbatim</span><span>last {k(usage.keepRecent)} tokens</span></span>
        <span className={css.ctxRow}>
          <span>Compactions</span>
          <span>
            {usage.compactions}
            {usage.lastCompact !== null && ` · last ${clock(usage.lastCompact.at)} (${usage.lastCompact.reason}) ${k(usage.lastCompact.before)} → ${k(usage.lastCompact.after)}`}
          </span>
        </span>
        <span className={css.ctxHint}>
          {usage.compacting
            ? 'Compacting now…'
            : usage.pending
              ? 'Compacting before the next step…'
              : message ?? 'Click to compact now: older history becomes a summary, recent messages stay.'}
        </span>
      </span>
    </span>
  )
}

/**
 * The Sub-session button: a small form that starts a new chat in this folder
 * with a self-contained brief (also `/subsession <brief>`, or ask the agent).
 * @param props - session, Host data and the chat opener.
 * @returns the button and its form.
 */
export function SubSessionButton({ panels, sessionId, openSession }: InjectFace<ComposerInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (data === null || !data.engine) return null
  const start = () => {
    const task = brief.trim()
    if (task === '' || busy) return
    setBusy(true)
    setError(null)
    const name = title.trim() || (task.split(/\r?\n/u)[0] ?? '').slice(0, 60)
    void panels.startSubSession(sessionId, name, task).then((result) => {
      if ('error' in result) {
        setError(result.error)
        return
      }
      setOpen(false)
      setTitle('')
      setBrief('')
      openSession(result.id)
    }).finally(() => { setBusy(false) })
  }
  const children = data.subSessions.length
  return (
    <span className={css.ctxWrap}>
      <button
        type="button"
        className={css.subBtn}
        aria-expanded={open}
        title="Start a sub-session: a new chat in this folder that works on its own brief"
        onClick={() => { setOpen(v => !v) }}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M4 2v7a3 3 0 0 0 3 3h5" /><path d="M10 9.5 12.5 12 10 14.5" />
        </svg>
        {children > 0 && <span className={css.subCount}>{children}</span>}
      </button>
      {open && (
        <span className={css.subForm}>
          <span className={css.ctxPopHead}><span>New sub-session</span></span>
          <input
            className={css.subInput}
            placeholder="Title (optional)"
            value={title}
            onChange={(e) => { setTitle(e.target.value) }}
          />
          <textarea
            className={css.subText}
            placeholder="Brief: goal, files, steps, how to verify. The new chat starts with only this."
            rows={5}
            value={brief}
            onChange={(e) => { setBrief(e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start() }}
          />
          {error !== null && <span className={css.subError}>{error}</span>}
          <span className={css.subActions}>
            <button type="button" className={css.subGhost} onClick={() => { setOpen(false) }}>Cancel</button>
            <button type="button" className={css.subPrimary} disabled={busy || brief.trim() === ''} onClick={start}>
              {busy ? 'Starting…' : 'Start'}
            </button>
          </span>
        </span>
      )}
    </span>
  )
}
