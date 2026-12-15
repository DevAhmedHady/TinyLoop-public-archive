/**
 * Chat Redesign pieces inside a conversation: the header's VS Code and
 * terminal buttons, compact tool rows (inline diff for edits, live output and
 * a running timer for shell), the Thinking chip and the follow-up hint.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { TinyLoopLiveShell } from '../types.ts'
import type { TinyLoopTodoItem } from '../types.ts'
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

type ToolProps = ToolCallViewProps & InjectFace<{ desk: DeskData; sessionId: string; panels: Panels }>

/** Last line the engine adds to a call the user skipped (cli/src/loop.ts SKIPPED_TEXT). */
const SKIPPED_RE = /skipped by the user: [^\n]*$/u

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

function StatusIcon({ state }: { state: 'running' | 'done' | 'error' | 'skipped' }) {
  if (state === 'skipped') {
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--tl-text-3)" strokeWidth="2.2" strokeLinecap="round" role="img" aria-label="Skipped"><path d="M5 6l7 6-7 6M13 6l7 6-7 6" /></svg>
  }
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

/**
 * Skip for a call that is stuck or failed: cancel a running call (the turn goes on), mark a row
 * that never got a result (orphaned), or tell the agent to move past a failed call.
 */
function SkipButton({ props, kind, what }: { props: ToolProps; kind: 'running' | 'orphaned' | 'failed'; what: string }) {
  const [state, setState] = useState<string>('idle')
  const title = kind === 'running'
    ? 'Cancel this call; the agent is told you skipped it and carries on'
    : kind === 'orphaned'
      ? 'This call never finished (the turn ended or the app restarted); mark it skipped'
      : 'Tell the agent to move on without retrying this call'
  return (
    <button
      type="button"
      className={css.skipButton}
      disabled={state === 'busy'}
      title={state === 'idle' || state === 'busy' ? title : state}
      onClick={(event) => {
        event.stopPropagation()
        setState('busy')
        void props.panels.skipCall(props.sessionId, props.callId, kind, what).then((text) => { setState(text) })
      }}
    >
      {state === 'busy' ? 'Skipping…' : 'Skip'}
    </button>
  )
}

function ToolRowShell(props: ToolProps & RowParts & { name: string; what?: string }) {
  const { data } = useSessionData(props.panels, props.sessionId)
  const text = resultText(props)
  const skipped = (data?.skippedCalls.includes(props.callId) ?? false) || SKIPPED_RE.test(text.trim())
  const pending = props.phase !== 'result'
  const state = skipped ? 'skipped' : pending ? 'running' : props.block.isError ? 'error' : 'done'
  // A row still "running" while no TinyLoop turn runs is orphaned (the turn ended or the app restarted).
  const skipKind = skipped || data === null ? null : pending ? (data.running ? 'running' : 'orphaned') : props.block.isError ? 'failed' : null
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
        {props.meta !== undefined && <span className={css.toolMeta}>{skipped && pending ? 'skipped' : props.meta}</span>}
        {skipKind !== null && <SkipButton props={props} kind={skipKind} what={props.what ?? `${props.name} ${typeof props.summary === 'string' ? props.summary : ''}`.trim()} />}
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
  const skippedByUser = SKIPPED_RE.test(text.trim())
  const exit = skippedByUser ? null : /(?:exit code (\S+)|timed out after \d+ s|aborted)$/u.exec(text.trim())
  const body = running ? (live?.text ?? '') : text.trim().replace(SKIPPED_RE, '').replace(/\n?(?:exit code \S+|timed out after \d+ s|aborted)$/u, '')
  const started = live?.startedAt ?? props.block.time
  const meta = running
    ? <span className={css.shine}>running · {Math.max(0, Math.round((now - started) / 1000))}s / {timeout}s</span>
    : [skippedByUser ? 'skipped' : exit === null ? null : exit[1] !== undefined ? (exit[1] === '0' ? 'exit 0' : `exit ${exit[1]}`) : exit[0], duration(props)].filter(Boolean).join(' · ')
  return (
    <ToolRowShell
      {...props}
      what={command}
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

function TodoGlyph({ status }: { status: TinyLoopTodoItem['status'] }) {
  if (status === 'done') {
    return (
      <span className={`${css.todoMark} ${css.todoDone}`} aria-hidden="true">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="8" cy="8" r="6.2" />
          <path d="M5.2 8.2l1.9 1.9 3.7-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    )
  }
  if (status === 'in_progress') {
    return <span className={css.todoMark} aria-hidden="true"><span className={css.pulseDot} /></span>
  }
  return (
    <span className={`${css.todoMark} ${css.todoPending}`} aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="8" cy="8" r="5.8" />
      </svg>
    </span>
  )
}

function parseTodoItems(props: ToolProps): readonly TinyLoopTodoItem[] {
  const text = resultText(props)
  const out: TinyLoopTodoItem[] = []
  for (const line of text.split('\n')) {
    const m = /^\[(x|~| )\]\s+(.+)$/u.exec(line.trim())
    if (m === null) continue
    const status: TinyLoopTodoItem['status'] = m[1] === 'x' ? 'done' : m[1] === '~' ? 'in_progress' : 'pending'
    const title = m[2]?.trim() ?? ''
    if (title === '') continue
    out.push({ title, status })
  }
  return out
}

/** Inline Claude-Desktop-style checkpoint row for `todo` tool calls. */
export function TodoToolRow(props: ToolProps) {
  const items = parseTodoItems(props)
  const done = items.filter(item => item.status === 'done').length
  const active = items.find(item => item.status === 'in_progress')
  const summary = active !== undefined ? active.title : items.length > 0 ? `${done}/${items.length} completed` : 'checklist'
  const meta = props.phase === 'result'
    ? [props.block.isError ? 'failed' : `${done}/${items.length}`, duration(props)].filter(Boolean).join(' · ')
    : undefined
  return (
    <ToolRowShell
      {...props}
      name="tasks"
      summary={summary}
      meta={meta}
      body={items.length > 0 ? (
        <div className={css.todoList}>
          {items.map((item, idx) => (
            <div key={`${idx}-${item.title}`} className={css.todoItem} data-status={item.status}>
              <TodoGlyph status={item.status} />
              <span>{item.title}</span>
            </div>
          ))}
        </div>
      ) : undefined}
    />
  )
}

/** Compact row for `list`, `fetch`, `subagent`, `ask_user` and `new_session` tool calls. */
export function ExtraToolRow(props: ToolProps) {
  const summary = props.toolName === 'list'
    ? (arg(props, 'path') || '.')
    : props.toolName === 'fetch'
      ? arg(props, 'url')
      : props.toolName === 'subagent'
        ? arg(props, 'task')
        : props.toolName === 'new_session'
          ? arg(props, 'title')
          : props.toolName === 'ask_user'
            ? 'questions'
            : 'checklist'
  const text = resultText(props)
  const running = props.phase !== 'result'
  // A sub-agent streams its steps (step n, tool calls, compactions) while it runs.
  const live = useLive(props.desk, props.sessionId, props.callId, running && props.toolName === 'subagent')
  const meta = props.phase === 'result'
    ? [props.block.isError ? 'failed' : 'done', duration(props)].filter(Boolean).join(' · ')
    : props.toolName === 'subagent' ? <span className={css.shine}>working</span> : undefined
  const body = props.phase === 'result'
    ? (text !== '' ? <pre className={css.toolOut}>{text}</pre> : undefined)
    : live !== null && live.text !== '' ? <pre className={css.termOut}>{live.text.replace(/\n+$/u, '')}</pre> : undefined
  return (
    <ToolRowShell
      {...props}
      name={props.toolName === 'new_session' ? 'sub-session' : props.toolName}
      {...props.toolName === 'subagent' && running ? { open: true } : {}}
      summary={summary}
      meta={meta}
      body={body}
    />
  )
}

/**
 * Copilot-style mode dropdown (`Agent` | `Plan` | `Ask`) in the chat composer.
 * @param props - session and Host calls.
 * @returns the mode dropdown button and menu, or nothing for non-TinyLoop chats.
 */
export function ModeChip({ panels, desk, sessionId }: InjectFace<ChatInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const wrapRef = useRef<HTMLSpanElement | null>(null)
  const workdir = data?.workdir?.workdir ?? null
  const info = useCell(desk.engine(workdir, true))

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current !== null && !wrapRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (data !== null && !data.engine) return null
  if (info === null) return null
  const modes = [
    ['agent', 'Agent', 'Full coding agent (edit, write, shell)'],
    ['plan', 'Plan', 'Read-only planning with interactive questions'],
    ['ask', 'Ask', 'Read-only Q&A without editing files'],
  ] as const
  const active = modes.find(([id]) => id === info.mode) ?? modes[0]
  return (
    <span ref={wrapRef} className={css.modeWrap}>
      <button
        type="button"
        className={css.chip}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        title={active[2]}
        onClick={() => { setOpen(v => !v) }}
      >
        <span>{active[1]}</span>
        <span className={css.toolDim} aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className={css.modeMenu} role="menu" aria-label="Chat mode">
          {modes.map(([id, label, desc]) => {
            const selected = info.mode === id
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={css.modeOption}
                disabled={busy}
                onClick={() => {
                  setOpen(false)
                  if (selected) return
                  setBusy(true)
                  void desk.saveMode(id).finally(() => { setBusy(false) })
                }}
              >
                <span className={css.modeOptionText}>
                  <span className={css.modeOptionLabel}>{label}</span>
                  <span className={css.modeOptionDesc}>{desc}</span>
                </span>
                {selected && <span className={css.modeCheck} aria-hidden="true">✓</span>}
              </button>
            )
          })}
        </div>
      )}
    </span>
  )
}

/**
 * Thinking and Sub-agents switch rows rendered inside the Model selection dropdown.
 * @param props - session and Host calls.
 * @returns switch rows for Thinking and Sub-agents.
 */
export function ModelMenuToggles({ panels, desk, sessionId }: InjectFace<ChatInjected>) {
  const { data } = useSessionData(panels, sessionId)
  const [busy, setBusy] = useState(false)
  const workdir = data?.workdir?.workdir ?? null
  const info = useCell(desk.engine(workdir, true))
  if (data !== null && !data.engine) return null
  if (info === null) return null
  const thinkingOn = info.thinking === 'on'
  const subagentsOn = info.subagents
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={thinkingOn}
        className={css.modelOptRow}
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void desk.saveThinking(thinkingOn ? 'off' : 'on').finally(() => { setBusy(false) })
        }}
      >
        <span>Thinking</span>
        <span className={css.modelOptPill} data-on={thinkingOn ? 'true' : undefined}>{thinkingOn ? 'On' : 'Off'}</span>
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={subagentsOn}
        className={css.modelOptRow}
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void desk.saveSubagents(!subagentsOn).finally(() => { setBusy(false) })
        }}
      >
        <span>Sub-agents</span>
        <span className={css.modelOptPill} data-on={subagentsOn ? 'true' : undefined}>{subagentsOn ? 'On' : 'Off'}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={css.modelOptRow}
        disabled={busy}
        onClick={() => {
          const next = info.todoPlacement === 'sidebar' ? 'inline' : 'sidebar'
          setBusy(true)
          void desk.saveTodoPlacement(next).finally(() => { setBusy(false) })
        }}
      >
        <span>Task list</span>
        <span className={css.modelOptPill} data-on="true">{info.todoPlacement === 'sidebar' ? 'Inspector' : 'Card'}</span>
      </button>
    </>
  )
}

/**
 * Claude-Desktop-style collapsible progress checkpoints card, shown either as its own card above the
 * composer or inside the inline Inspector, depending on the user's `todoPlacement` setting.
 * @param props - session, panel data, desk, and target slot placement.
 * @returns the checkpoint card when active for this placement, else nothing.
 */
export function TodoCheckpoints({
  panels,
  desk,
  sessionId,
  placement = 'inline',
}: InjectFace<ChatInjected> & { placement?: 'inline' | 'sidebar' }) {
  const { data } = useSessionData(panels, sessionId)
  const info = useCell(desk.engine(data?.workdir?.workdir ?? null, true))
  const [open, setOpen] = useState(true)
  const activePlacement = info?.todoPlacement ?? 'sidebar'
  const todos = data?.todos ?? []
  if (activePlacement !== placement || todos.length === 0) return null
  const done = todos.filter(item => item.status === 'done').length
  const active = todos.find(item => item.status === 'in_progress')
  const allDone = done === todos.length
  const pct = Math.round((done / todos.length) * 100)
  const headline = allDone
    ? 'All tasks completed'
    : active !== undefined ? active.title : 'Tasks'
  return (
    <div className={css.todoDock} data-placement={placement} aria-label="Task progress checkpoints">
      <button type="button" className={css.todoHead} aria-expanded={open} onClick={() => { setOpen(v => !v) }}>
        <TodoGlyph status={allDone ? 'done' : active !== undefined ? 'in_progress' : 'pending'} />
        <span className={css.todoTitle}>{headline}</span>
        <span className={css.todoCount}>{done} / {todos.length}</span>
        <span className={css.toolDim} aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      <div className={css.todoBar}>
        <div className={css.todoBarFill} style={{ width: `${pct}%` }} />
      </div>
      {open && (
        <div className={css.todoList}>
          {todos.map((item, idx) => (
            <div key={`${idx}-${item.title}`} className={css.todoItem} data-status={item.status}>
              <TodoGlyph status={item.status} />
              <span>{item.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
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
