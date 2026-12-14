/**
 * Chat Redesign pieces inside a conversation: the header's VS Code and
 * terminal buttons, compact tool rows (inline diff for edits, live output and
 * a running timer for shell), the Thinking chip and the follow-up hint.
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { TinyLoopLiveShell } from '../types.ts'
import { useCell, useSessionData, type Panels } from './data.ts'
import type { DeskData } from './desk.ts'
import type { SessionRow, Source } from './Projects.tsx'
import css from './redesign.module.css'

/** Registration share of the chat pieces. */
export interface ChatInjected {
  panels: Panels
  desk: DeskData
  sessionId: string
}

// ---- Header ----

/**
 * "Open folder in VS Code" and "Open terminal here" for the session's folder.
 * @param props - session and Host calls.
 * @returns the two buttons, or nothing before the folder is known.
 */
export function OpenInButtons({ panels, desk, sessionId }: InjectFace<ChatInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const [error, setError] = useState<string | null>(null)
  const folder = data?.workdir?.workdir
  if (folder === undefined) return null
  const open = async (app: 'code' | 'terminal') => {
    setError(await desk.openFolder(app, folder))
  }
  return (
    <span className={css.headerButtons}>
      <button type="button" className={css.iconButton} aria-label="Open folder in VS Code" title={error ?? 'Open folder in VS Code'} onClick={() => { void open('code') }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 4l-4 16" /></svg>
      </button>
      <button type="button" className={css.iconButton} aria-label="Open terminal here" title={error ?? 'Open terminal here'} onClick={() => { void open('terminal') }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 3 3-3 3M12 15h5" /></svg>
      </button>
    </span>
  )
}

// ---- Tool rows ----

type ToolProps = ToolCallViewProps & InjectFace<{ desk: DeskData; sessionId: string }>

function resultText(props: ToolProps): string {
  if (props.phase !== 'result') return ''
  return props.block.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')
}

function arg(props: ToolProps, ...keys: string[]): string {
  for (const key of keys) {
    const value = props.block.args.text(key)
    if (value !== undefined) return value
  }
  return ''
}

function relative(path: string, cwd: string | undefined): string {
  if (cwd === undefined || path === '') return path
  const norm = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/u, '')
  const root = norm(cwd)
  const full = norm(path)
  return full.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? full.slice(root.length + 1) : path
}

function seconds(ms: number): string {
  return ms < 1000 ? `${(ms / 1000).toFixed(1)}s` : ms < 60_000 ? `${(ms / 1000).toFixed(1).replace(/\.0$/u, '')}s` : `${Math.floor(ms / 60_000)}:${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}`
}

function lines(text: string): number {
  return text === '' ? 0 : text.replace(/\n$/u, '').split('\n').length
}

function StatusIcon({ state }: { state: 'running' | 'done' | 'error' }) {
  if (state === 'running') {
    return <svg className={css.spin} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--tl-orange)" strokeWidth="2.4" strokeLinecap="round" role="img" aria-label="Running"><path d="M12 3a9 9 0 1 0 9 9" /></svg>
  }
  if (state === 'error') {
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--tl-red)" strokeWidth="2.4" role="img" aria-label="Failed"><path d="M6 6l12 12M18 6 6 18" /></svg>
  }
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--tl-green)" strokeWidth="2.4" role="img" aria-label="Done"><path d="m5 12 5 5 9-10" /></svg>
}

interface RowParts {
  summary: ReactNode
  meta?: ReactNode
  action?: ReactNode
  body?: ReactNode
  open?: boolean
}

function ToolRowShell(props: ToolProps & RowParts & { name: string }) {
  const state = props.phase !== 'result' ? 'running' : props.block.isError ? 'error' : 'done'
  const [open, setOpen] = useState(props.open ?? false)
  const expandable = props.body !== undefined && props.body !== null
  return (
    <div className={css.toolRow} data-state={state}>
      <div
        className={css.toolHead}
        role={expandable ? 'button' : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? open : undefined}
        onClick={expandable ? () => { setOpen(!open) } : undefined}
        onKeyDown={expandable ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(!open) } } : undefined}
      >
        <StatusIcon state={state} />
        <span className={css.toolName}>{props.name}</span>
        <span className={css.toolSummary}>{props.summary}</span>
        {props.meta !== undefined && <span className={css.toolMeta}>{props.meta}</span>}
        {props.action}
      </div>
      {expandable && open && props.body}
    </div>
  )
}

function duration(props: ToolProps): string | null {
  if (props.phase !== 'result' || props.block.callTime === null) return null
  return seconds(Math.max(0, props.block.time - props.block.callTime))
}

/** read: path, line range, line count, time; the numbered lines on click. */
export function ReadToolRow(props: ToolProps) {
  const path = relative(arg(props, 'path', 'file_path'), props.cwd)
  const offset = Number(props.block.args.value('offset') ?? 0) || 0
  const text = resultText(props)
  const numbered = text.split('\n').filter(line => /^\d+\t/u.test(line))
  const first = numbered[0]?.split('\t')[0]
  const last = numbered.at(-1)?.split('\t')[0]
  const range = first !== undefined && last !== undefined ? `L${first}–${last}` : offset > 0 ? `L${offset}` : ''
  const meta = props.phase === 'result' ? [props.block.isError ? 'failed' : `${numbered.length} lines`, duration(props)].filter(Boolean).join(' · ') : undefined
  return (
    <ToolRowShell
      {...props}
      name="read"
      summary={<>{path}{range !== '' && <span className={css.toolDim}> {range}</span>}</>}
      meta={meta}
      body={props.phase === 'result' ? <pre className={css.toolOut}>{text}</pre> : undefined}
    />
  )
}

/** grep and glob: pattern, match count, time; the matches on click. */
export function SearchToolRow(props: ToolProps) {
  const pattern = arg(props, 'pattern')
  const where = arg(props, 'path', 'glob')
  const text = resultText(props)
  const empty = /^no (matches|files match)/u.test(text)
  const count = empty ? 0 : text.split('\n').filter(line => line !== '' && !line.startsWith('[truncated')).length
  const noun = props.toolName === 'glob' ? (count === 1 ? 'file' : 'files') : (count === 1 ? 'match' : 'matches')
  const meta = props.phase === 'result' ? [props.block.isError ? 'failed' : `${count} ${noun}`, duration(props)].filter(Boolean).join(' · ') : undefined
  return (
    <ToolRowShell
      {...props}
      name={props.toolName}
      summary={<>{props.toolName === 'grep' ? `"${pattern}"` : pattern}{where !== '' && <span className={css.toolDim}> {where}</span>}</>}
      meta={meta}
      body={props.phase === 'result' && !empty ? <pre className={css.toolOut}>{text}</pre> : undefined}
    />
  )
}

interface DiffLine { kind: 'ctx' | 'del' | 'add'; no: number | null; text: string }

function editDiff(oldText: string, newText: string, result: string): DiffLine[] {
  const numbered = result.split('\n').slice(1).filter(line => /^\d+\t/u.test(line)).map((line) => {
    const tab = line.indexOf('\t')
    return { no: Number(line.slice(0, tab)), text: line.slice(tab + 1) }
  })
  const oldLines = oldText.replace(/\r\n/gu, '\n').split('\n')
  const newLines = newText.replace(/\r\n/gu, '\n').split('\n')
  // The edit tool echoes one line before the change and the changed lines; find where new_string starts.
  const firstNew = newLines[0] ?? ''
  const startIndex = numbered.findIndex((line, index) => index > 0 && line.text.endsWith(firstNew)) >= 0
    ? numbered.findIndex((line, index) => index > 0 && line.text.endsWith(firstNew))
    : numbered.length > 1 ? 1 : 0
  const start = numbered[startIndex]?.no ?? null
  const before = startIndex > 0 ? numbered.slice(0, startIndex) : []
  const after = numbered.slice(startIndex + newLines.length)
  return [
    ...before.map(line => ({ kind: 'ctx' as const, no: line.no, text: line.text })),
    ...oldLines.map((text, index) => ({ kind: 'del' as const, no: start === null ? null : start + index, text })),
    ...newLines.map((text, index) => ({ kind: 'add' as const, no: start === null ? null : start + index, text })),
    ...after.map(line => ({ kind: 'ctx' as const, no: line.no, text: line.text })),
  ]
}

function DiffBox({ rows }: { rows: readonly DiffLine[] }) {
  return (
    <div className={css.diffBox}>
      {rows.map((row, index) => (
        <div key={index} className={css.diffLine} data-kind={row.kind}>
          <span className={css.diffNo}>{row.no ?? ''}</span>
          <span>{row.kind === 'del' ? '− ' : row.kind === 'add' ? '+ ' : '  '}{row.text}</span>
        </div>
      ))}
    </div>
  )
}

/** edit: path with +/− counts and the inline diff; write: path and line count. */
export function EditToolRow(props: ToolProps & { openDiff?: () => void }) {
  const path = relative(arg(props, 'path', 'file_path'), props.cwd)
  const text = resultText(props)
  if (props.toolName === 'write') {
    const content = arg(props, 'content')
    const created = text.startsWith('created')
    const meta = props.phase === 'result' ? (props.block.isError ? 'failed' : `${created ? 'new file' : 'replaced'} · ${lines(content)} lines`) : `${lines(content)} lines`
    return (
      <ToolRowShell
        {...props}
        name="write"
        summary={<>{path} <span className={css.add}>+{lines(content)}</span></>}
        meta={meta}
        body={props.phase === 'result' && props.block.isError ? <pre className={css.toolOut}>{text}</pre> : <DiffBox rows={content.replace(/\n$/u, '').split('\n').slice(0, 60).map((line, index) => ({ kind: 'add', no: index + 1, text: line }))} />}
      />
    )
  }
  const oldText = arg(props, 'old_string', 'old_str')
  const newText = arg(props, 'new_string', 'new_str')
  const failed = props.phase === 'result' && props.block.isError
  return (
    <ToolRowShell
      {...props}
      name="edit"
      open={!failed}
      summary={<>{path} <span className={css.add}>+{lines(newText)}</span> <span className={css.del}>−{lines(oldText)}</span></>}
      meta={failed ? 'failed' : duration(props) ?? undefined}
      action={props.phase === 'result' && !failed && path !== ''
        ? <button type="button" className={css.linkButton} onClick={(event) => { event.stopPropagation(); props.openFile(arg(props, 'path', 'file_path')) }}>Open file</button>
        : undefined}
      body={failed ? <pre className={css.toolOut}>{text}</pre> : <DiffBox rows={editDiff(oldText, newText, text)} />}
    />
  )
}

function useLive(desk: DeskData, sessionId: string, callId: string, running: boolean): TinyLoopLiveShell | null {
  const [live, setLive] = useState<TinyLoopLiveShell | null>(null)
  useEffect(() => {
    if (!running) return
    let stop = false
    const tick = async () => {
      const value = await desk.liveShell(sessionId)
      if (!stop) setLive(value !== null && value.callId === callId ? value : null)
    }
    void tick()
    const timer = setInterval(() => { void tick() }, 700)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [desk, sessionId, callId, running])
  return live
}

/** shell: the command; while running a timer against its timeout and the live output; then exit code, time and output. */
export function ShellToolRow(props: ToolProps) {
  const command = arg(props, 'command')
  const timeout = Math.min(600, Math.max(1, Number(props.block.args.value('timeout_s') ?? 120) || 120))
  const running = props.phase !== 'result'
  const live = useLive(props.desk, props.sessionId, props.callId, running)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [running])
  const text = resultText(props)
  const exit = /(?:exit code (\S+)|timed out after \d+ s|aborted)$/u.exec(text.trim())
  const body = running ? (live?.text ?? '') : text.replace(/\n?(?:exit code \S+|timed out after \d+ s|aborted)$/u, '')
  const started = live?.startedAt ?? props.block.time
  const meta = running
    ? <span className={css.shine}>running · {Math.max(0, Math.round((now - started) / 1000))}s / {timeout}s</span>
    : [exit === null ? null : exit[1] !== undefined ? (exit[1] === '0' ? 'exit 0' : `exit ${exit[1]}`) : exit[0], duration(props)].filter(Boolean).join(' · ')
  return (
    <ToolRowShell
      {...props}
      name="shell"
      open={running}
      summary={command}
      meta={meta}
      body={running || body.trim() !== ''
        ? <pre className={css.termOut}>{body.replace(/\n+$/u, '')}{running && <span className={css.blink}>▍</span>}</pre>
        : undefined}
    />
  )
}

// ---- Composer ----

/**
 * "Thinking off/on" for TinyLoop chats, from the folder's tinyloop.config.yaml (or the default).
 * @param props - session and Host calls.
 * @returns the chip, or nothing for other chats.
 */
export function ThinkingChip({ panels, desk, sessionId }: InjectFace<ChatInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const server = useCell(panels.overview)?.server ?? null
  const workdir = data?.workdir?.workdir ?? null
  const info = useCell(desk.engine(workdir, server === null ? true : /127\.0\.0\.1|localhost/u.test(server.baseUrl)))
  if (data !== null && !data.engine) return null
  if (info === null) return null
  const title = info.thinkingField === 'none'
    ? 'This server gets no thinking switch.'
    : `Set thinking: ${info.thinking === 'on' ? 'off' : 'on'} in ${info.configSource === 'defaults' ? 'tinyloop.config.yaml in the folder' : info.configSource} to change it.`
  return <span className={css.chip} title={title}>Thinking {info.thinkingField === 'none' ? 'n/a' : info.thinking}</span>
}

/**
 * The line under the composer while the agent works.
 * @param props - session list and session id.
 * @returns the hint, or nothing while idle.
 */
type HintProps = InjectFace<{ sessions: Source<{ readonly byId: Readonly<Record<string, SessionRow>> }>; sessionId: string }>

export function FollowUpHint({ sessions, sessionId }: HintProps) {
  const [running, setRunning] = useState(() => sessions.getSnapshot().byId[sessionId]?.running === true)
  useEffect(() => sessions.subscribe(() => { setRunning(sessions.getSnapshot().byId[sessionId]?.running === true) }), [sessions, sessionId])
  if (!running) return null
  return <p className={css.followHint}>Follow-ups queue until this turn ends · Enter to send · Shift+Enter for a new line</p>
}
