/**
 * Run inspector: a section of the session panel (beside the chat, under Environment)
 * with the task list, context, this run, working hours, sub-sessions and changed files.
 * The session panel scrolls it; it is sized for the panel's 300–360px column.
 * @module @deepseek-ai/dsh-client-ui-tinyloop/client/Inspector
 */

import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useSessionData, type Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import { TodoCheckpoints } from './Chat.tsx'
import { ChangedFileList, DiffStat } from './DiffView.tsx'
import { confirmRevert, focusChange } from './changes-nav.ts'
import { decimalHours, percent, tokens, workDuration } from './format.ts'
import css from './inspector.module.css'

/** Registration share. */
export interface InspectorInjected {
  panels: Panels
  desk: DeskData
  sessionId: string
  /** Open another chat (a sub-session or the parent). */
  openSession?: (sessionId: string) => void
}

/**
 * The inspector section of one chat.
 * @param props - session id, panel data and navigation.
 * @returns the section body, or nothing before TinyLoop ran the chat (the panel then hides its title).
 */
export function Inspector({ sessionId, panels, desk, openSession }: InjectFace<InspectorInjected>) {
  const { data, requests } = useSessionData(panels, sessionId)
  if (data === null || !data.engine) return null
  const stats = data.stats
  // The engine's context meter (current size, after compactions) wins over the last request's usage.
  const meter = data.context
  const contextWindow = meter?.window ?? null
  const context = stats.context
  const used = meter?.tokens ?? context.prompt + context.output
  const share = contextWindow === null || contextWindow === 0 ? null : used / contextWindow
  const files = data.changes.filter(file => file.status !== 'unchanged')
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0)
  const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0)
  const last = requests.at(-1)
  const level = share === null ? 'ok' : share >= 0.85 ? 'high' : share >= 0.6 ? 'warn' : 'ok'
  const isRepo = data.workdir?.isRepo !== false
  const parent = data.parentSession
  const cachedShare = percent(context.prompt === 0 ? null : context.cached / context.prompt)
  const prefix = stats.requests === 0
    ? '–'
    : stats.prefixStableRequests === stats.requests ? `stable (${stats.requests})` : `kept ${stats.prefixStableRequests} of ${stats.requests}`

  return (
    <div className={css.root}>
      {data.todos.length > 0 && (
        <div className={css.todos}>
          <TodoCheckpoints panels={panels} desk={desk} sessionId={sessionId} placement="sidebar" />
        </div>
      )}

      <section className={css.group}>
        <h4 className={css.head}>
          Context
          {data.running && <span className={css.live}>running</span>}
        </h4>
        {stats.requests === 0
          ? <p className={css.note}>Nothing sent yet.</p>
          : (
            <>
              <div className={css.big}>
                <span className={css.bigValue}>{tokens(used)}</span>
                {contextWindow !== null && <span className={css.dim}>/ {tokens(contextWindow)}</span>}
                <span className={css.right}>{percent(share)}</span>
              </div>
              {share !== null && (
                <div className={css.track} data-level={level}>
                  <span style={{ width: `${Math.min(100, share * 100)}%` }} />
                  {meter !== null && contextWindow !== null && meter.threshold > 0 && (
                    <i style={{ left: `${Math.min(100, (meter.threshold / contextWindow) * 100)}%` }} title="Auto-compact starts here" />
                  )}
                </div>
              )}
              <Row label="Cached prompt" value={`${tokens(context.cached)} · ${cachedShare}`} />
              <Row label="New prompt" value={tokens(context.fresh)} />
              <Row label="Output" value={tokens(context.output)} />
              {meter !== null && meter.compactions > 0 && <Row label="Compactions" value={String(meter.compactions)} />}
            </>
          )}
      </section>

      <section className={css.group}>
        <h4 className={css.head}>This run</h4>
        <Row label="Decode" value={stats.lastDecodeTokS == null ? '–' : `${Math.round(stats.lastDecodeTokS)} tok/s`} />
        <Row label="First token" value={stats.lastFirstByteMs == null ? '–' : `${stats.lastFirstByteMs} ms`} />
        <Row label="Requests · tool calls" value={`${stats.requests} · ${stats.toolCalls}`} />
        <Row label="Prefix" value={prefix} />
        {last?.totalMs != null && <Row label="Last request" value={`${(last.totalMs / 1000).toFixed(1)} s`} />}
      </section>

      {data.workHours.days.length > 0 && (
        <section className={css.group}>
          <h4 className={css.head}>Working hours</h4>
          <Row label="Total" value={`${workDuration(data.workHours.totalMs)} (${decimalHours(data.workHours.totalMs)})`} />
          <div className={css.days}>
            {data.workHours.days.map(day => <Row key={day.date} label={day.date} value={workDuration(day.activeMs)} />)}
          </div>
        </section>
      )}

      {(parent !== null || data.subSessions.length > 0) && (
        <section className={css.group}>
          <h4 className={css.head}>Sub-sessions</h4>
          {parent !== null && (
            <button type="button" className={css.link} onClick={() => { openSession?.(parent) }}>↰ Parent chat</button>
          )}
          {data.subSessions.map(child => (
            <button key={child.id} type="button" className={css.link} onClick={() => { openSession?.(child.id) }} title={child.id}>↳ {child.title}</button>
          ))}
        </section>
      )}

      <section className={css.group}>
        <h4 className={css.head}>
          Changes
          {files.length > 0 && <DiffStat added={added} removed={removed} squares={false} />}
        </h4>
        {files.length === 0
          ? <p className={css.note}>No changes yet.</p>
          : (
            <>
              <ChangedFileList files={files} panels={panels} sessionId={sessionId} isRepo={isRepo} />
              <div className={css.actions}>
                <button type="button" className={css.action} onClick={() => { if (files[0] !== undefined) focusChange(files[0].path) }}>Review</button>
                <button type="button" className={css.action} onClick={() => { void confirmRevert(panels, sessionId, files.map(file => file.path), isRepo) }}>
                  Revert all
                </button>
              </div>
            </>
          )}
      </section>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className={css.row}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}
