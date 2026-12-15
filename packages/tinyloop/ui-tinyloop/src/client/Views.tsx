/** Chat header line and the Changes and Raw requests views. */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useSessionData, type Panels } from './data.ts'
import { percent, tildePath, timeOfDay, tokens } from './format.ts'
import { confirmRevert, onFocusChange } from './changes-nav.ts'
import { DiffFileCard, DiffModeSwitch } from './DiffView.tsx'
import css from './tl.module.css'
import diffCss from './diff.module.css'

/** Registration share of every session panel. */
export interface PanelsInjected {
  panels: Panels
}

type HeaderProps = PropsRuntime<'conversation.session.header.actions'> & InjectFace<PanelsInjected>
type ViewProps = PropsRuntime<'conversation.view'> & InjectFace<PanelsInjected>

/**
 * "~/path · ⎇ branch · N files changed" beside the session title.
 * @param props - session id and panel data.
 * @returns the line, or nothing before TinyLoop ran the session.
 */
export function HeaderInfo({ sessionId, panels }: HeaderProps) {
  const { data } = useSessionData(panels, sessionId)
  const here = useRef<HTMLSpanElement>(null)
  const changed = data?.changes.filter(file => file.status !== 'unchanged').length ?? 0
  // The stock header takes static view labels: the Changes tab gets its count as an attribute
  // (drawn by redesign.css), and the title its full text as a tooltip for when it is cut short.
  useEffect(() => {
    const header = here.current?.closest('header')
    if (header == null) return
    const apply = () => {
      const tab = [...header.querySelectorAll<HTMLElement>('[data-conversation-tabs] [role="tab"]')]
        .find(button => button.textContent.trim().startsWith('Changes'))
      if (tab !== undefined) {
        if (changed > 0) tab.dataset['tlCount'] = String(changed)
        else delete tab.dataset['tlCount']
      }
      const crumbs = header.querySelector<HTMLElement>('[class*="_crumbs"]')
      if (crumbs !== null) crumbs.title = crumbs.textContent.trim()
    }
    apply()
    // The tabs mount and fold after this line renders; only attributes are written, so no loop.
    const observer = new MutationObserver(apply)
    observer.observe(header, { childList: true, subtree: true })
    return () => { observer.disconnect() }
  }, [changed])
  if (data?.workdir == null) return null
  return (
    <span ref={here} className={css.headerInfo} title={data.workdir.workdir}>
      <span className={css.headerPath}>{tildePath(data.workdir.workdir)}</span>
      {data.workdir.branch !== null && <><span className={css.headerSep}>·</span><span>⎇ {data.workdir.branch}</span></>}
      {data.workdir.isRepo && <><span className={css.headerSep}>·</span><span>{changed === 1 ? '1 file changed' : `${changed} files changed`}</span></>}
    </span>
  )
}

/**
 * Files this session's tool calls wrote, GitHub / VS Code style: a sticky toolbar
 * (totals, Unified / Split, expand or collapse all, revert all) and one card per file.
 * @param props - session id and panel data.
 * @returns the view.
 */
export function ChangesView({ sessionId, panels }: ViewProps) {
  const { data } = useSessionData(panels, sessionId)
  const files = data?.changes.filter(file => file.status !== 'unchanged') ?? []
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [diffs, setDiffs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const revision = data?.revision ?? 0
  const isRepo = data?.workdir?.isRepo !== false
  const openPaths = files.map(file => file.path).filter(path => !closed.has(path))
  const openKey = openPaths.join('\n')

  useEffect(() => {
    let live = true
    for (const path of openKey === '' ? [] : openKey.split('\n')) {
      void panels.diff(sessionId, path).then((text) => { if (live) setDiffs(d => ({ ...d, [path]: text })) })
    }
    return () => { live = false }
  }, [panels, sessionId, openKey, revision])

  useEffect(() => onFocusChange((path) => {
    setClosed((set) => { const next = new Set(set); next.delete(path); return next })
    // After the card opens, bring it to the top of the view.
    requestAnimationFrame(() => { document.getElementById(`tl-diff-${path}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }) })
  }), [])

  const revert = useCallback(async (paths: string[]): Promise<void> => {
    setBusy(true)
    try { await confirmRevert(panels, sessionId, paths, isRepo) } finally { setBusy(false) }
  }, [panels, sessionId, isRepo])
  const toggle = useCallback((path: string): void => {
    setClosed((set) => {
      const next = new Set(set)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])
  const revertOne = useCallback((path: string): void => { void revert([path]) }, [revert])
  const totalAdded = files.reduce((sum, file) => sum + (file.added ?? 0), 0)
  const totalRemoved = files.reduce((sum, file) => sum + (file.removed ?? 0), 0)

  return (
    <div className={css.view}>
      <div className={css.viewInner}>
        <div className={diffCss.toolbar}>
          <span className={diffCss.summary}>
            <b>{files.length === 1 ? '1 file changed' : `${files.length} files changed`}</b>
            {files.length > 0 && (
              <> <span className={diffCss.plus}>+{totalAdded}</span> <span className={diffCss.minus}>−{totalRemoved}</span></>
            )}
            {data?.workdir != null && (
              <span className={css.dim}> · {tildePath(data.workdir.workdir)}{isRepo ? '' : ' · against the files before this chat'}</span>
            )}
          </span>
          {files.length > 0 && (
            <>
              <DiffModeSwitch />
              <button type="button" className={diffCss.ghost} onClick={() => { setClosed(closed.size === 0 ? new Set(files.map(f => f.path)) : new Set()) }}>
                {closed.size === 0 ? 'Collapse all' : 'Expand all'}
              </button>
              <button type="button" className={diffCss.ghost} disabled={busy} onClick={() => { void revert(files.map(f => f.path)) }}>Revert all</button>
            </>
          )}
        </div>
        {files.length === 0 && (
          <div className={css.empty}>No changes yet. Files the agent writes show up here with their diff.</div>
        )}
        {files.map(file => (
          <div key={file.path} id={`tl-diff-${file.path}`}>
            <DiffFileCard
              file={file}
              text={diffs[file.path] ?? null}
              open={!closed.has(file.path)}
              busy={busy}
              onToggle={toggle}
              onRevert={revertOne}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Pretty-print a JSON body; falls back to the raw text. */
function pretty(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}

/**
 * Every model request of the session with its token counts, and the exact body sent.
 * @param props - session id and panel data.
 * @returns the view.
 */
export function RawRequestsView({ sessionId, panels }: ViewProps) {
  const { data, requests } = useSessionData(panels, sessionId)
  const [seq, setSeq] = useState<number | null>(null)
  const [body, setBody] = useState<string | null>(null)
  const [raw, setRaw] = useState(false)
  const selected = seq ?? requests.at(-1)?.seq ?? null

  useEffect(() => {
    if (selected === null) return
    let live = true
    setBody(null)
    void panels.requestBody(sessionId, selected).then((text) => { if (live) setBody(text) })
    return () => { live = false }
  }, [panels, sessionId, selected])

  return (
    <div className={css.view}>
      <div className={css.viewInner}>
        <div className={css.viewTitle}>
          <span className={css.grow}>{requests.length === 1 ? '1 request' : `${requests.length} requests`}</span>
          {data !== null && data.stats.prefix !== '' && <span className={`${css.mono} ${css.dim}`}>prefix {data.stats.prefix.slice(0, 8)} · unchanged across {data.stats.prefixStableRequests}</span>}
        </div>
        {requests.length === 0
          ? <div className={css.empty}>No requests yet. Each request TinyLoop sends to the model is listed here with its exact body.</div>
          : (
            <div className={css.card}>
              <table className={css.table}>
                <thead>
                  <tr>
                    <th>#</th><th>Time</th>
                    {['Msgs', 'Bytes', 'Prompt', 'Cached', 'Output', 'First token', 'Total'].map(h => <th key={h} className={css.num}>{h}</th>)}
                    <th>Finish</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map(r => (
                    <tr key={r.seq} data-clickable data-active={r.seq === selected ? '' : undefined} onClick={() => { setSeq(r.seq) }}>
                      <td className={css.mono}>{r.seq}</td>
                      <td className={css.mono}>{timeOfDay(r.time)}</td>
                      <td className={css.num}>{r.messages}</td>
                      <td className={css.num}>{r.requestBytes === null ? '–' : r.requestBytes.toLocaleString()}</td>
                      <td className={css.num}>{tokens(r.promptTokens)}</td>
                      <td className={css.num}>{r.cachedTokens === null || r.promptTokens === null || r.promptTokens === 0 ? '–' : `${tokens(r.cachedTokens)} · ${percent(r.cachedTokens / r.promptTokens)}`}</td>
                      <td className={css.num}>{tokens(r.completionTokens)}</td>
                      <td className={css.num}>{r.firstByteMs === null ? '–' : `${r.firstByteMs} ms`}</td>
                      <td className={css.num}>{r.totalMs === null ? '–' : `${(r.totalMs / 1000).toFixed(1)} s`}</td>
                      <td>{r.finishReason ?? '–'}{r.toolCalls > 0 ? ` · ${r.toolCalls} tool${r.toolCalls === 1 ? '' : 's'}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        {selected !== null && (
          <div className={css.card}>
            <div className={css.cardHead}>
              <span className={css.grow}>Request {selected} body</span>
              <button type="button" className={css.link} onClick={() => { setRaw(!raw) }}>{raw ? 'Formatted' : 'Exact bytes'}</button>
              {body !== null && <button type="button" className={css.link} onClick={() => { void navigator.clipboard.writeText(body) }}>Copy</button>}
            </div>
            <pre className={css.body}>{body === null ? 'This request\'s body was not kept (bodies are kept from this version on, the last 200 per session).' : raw ? body : pretty(body)}</pre>
          </div>
        )}
      </div>
    </div>
  )
}
