/** Chat header line and the Changes and Raw requests views. */

import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useSessionData, type Panels } from './data.ts'
import { percent, tildePath, timeOfDay, tokens } from './format.ts'
import css from './tl.module.css'

/** Registration share of every session panel. */
export interface PanelsInjected {
  panels: Panels
}

/** Registration share of the inspector button. */
export interface InspectorButtonInjected extends PanelsInjected {
  toggleInspector: () => void
}

type HeaderProps = PropsRuntime<'conversation.session.header.actions'> & InjectFace<PanelsInjected>
type ButtonProps = PropsRuntime<'conversation.session.header.utilities'> & InjectFace<InspectorButtonInjected>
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
 * Header button that shows or hides the run inspector.
 * @param props - session id and the toggle.
 * @returns the button.
 */
export function InspectorButton({ toggleInspector }: ButtonProps) {
  return (
    <button type="button" className={css.headerButton} title="Run inspector" aria-label="Run inspector" onClick={toggleInspector}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M15 4v16" />
      </svg>
    </button>
  )
}

/** Colour one unified-diff line. */
function lineClass(line: string): string {
  const meta = ['+++', '---', 'diff ', 'index '].some(head => line.startsWith(head))
  if (meta) return css.diffMeta ?? ''
  if (line.startsWith('@@')) return css.diffHunk ?? ''
  if (line.startsWith('+')) return css.diffAdd ?? ''
  if (line.startsWith('-')) return css.diffDel ?? ''
  return ''
}

/**
 * A unified diff with added and removed lines coloured.
 * @param props - diff text.
 * @returns the block.
 */
export function DiffBlock({ text }: { text: string }) {
  if (text.trim() === '') return <div className={css.note}>No difference against HEAD.</div>
  return (
    <pre className={css.diff}>
      {text.replace(/\n$/u, '').split('\n').map((line, i) => <div key={i} className={`${css.diffLine} ${lineClass(line)}`}>{line === '' ? ' ' : line}</div>)}
    </pre>
  )
}

/**
 * Files this session's tool calls wrote, each with its diff against HEAD.
 * @param props - session id and panel data.
 * @returns the view.
 */
export function ChangesView({ sessionId, panels }: ViewProps) {
  const { data } = useSessionData(panels, sessionId)
  const files = data?.changes.filter(file => file.status !== 'unchanged') ?? []
  const [open, setOpen] = useState<string | null>(null)
  const [diffs, setDiffs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const selected = open ?? files[0]?.path ?? null
  const revision = data?.revision ?? 0

  useEffect(() => {
    if (selected === null) return
    let live = true
    void panels.diff(sessionId, selected).then((text) => { if (live) setDiffs(d => ({ ...d, [selected]: text })) })
    return () => { live = false }
  }, [panels, sessionId, selected, revision])

  const revert = async (paths: string[]): Promise<void> => {
    const what = paths.length === 1 ? paths[0] : `${paths.length} files`
    if (!window.confirm(`Revert ${what} to the last commit? Files this session created are deleted.`)) return
    setBusy(true)
    try { await panels.revert(sessionId, paths) } finally { setBusy(false) }
  }

  return (
    <div className={css.view}>
      <div className={css.viewInner}>
        <div className={css.viewTitle}>
          <span className={css.grow}>{files.length === 1 ? '1 file changed' : `${files.length} files changed`}</span>
          {data?.workdir != null && <span className={`${css.mono} ${css.dim}`}>{tildePath(data.workdir.workdir)}</span>}
          {files.length > 0 && <button type="button" className={css.button} disabled={busy} onClick={() => { void revert(files.map(f => f.path)) }}>Revert all</button>}
        </div>
        {data?.workdir?.isRepo === false && (
          <div className={css.empty}>This folder is not a git repository, so changes cannot be listed.</div>
        )}
        {files.length === 0 && data?.workdir?.isRepo !== false && (
          <div className={css.empty}>No changes yet. Files the agent writes show up here with their diff.</div>
        )}
        {files.map(file => (
          <div key={file.path} className={css.card}>
            <div className={`${css.cardHead} ${css.rowButton}`} onClick={() => { setOpen(selected === file.path ? '' : file.path) }}>
              <span className={`${css.mono} ${css.grow}`}>{file.path}</span>
              {file.status === 'added' && <span className={css.green}>new</span>}
              {file.status === 'deleted' && <span className={css.red}>deleted</span>}
              {file.added !== null && <span className={`${css.mono} ${css.green}`}>+{file.added}</span>}
              {file.removed !== null && <span className={`${css.mono} ${css.red}`}>−{file.removed}</span>}
              <button type="button" className={css.link} disabled={busy} onClick={(event) => { event.stopPropagation(); void revert([file.path]) }}>Revert</button>
            </div>
            {selected === file.path && <div className={css.cardBody}><DiffBlock text={diffs[file.path] ?? ''} /></div>}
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
