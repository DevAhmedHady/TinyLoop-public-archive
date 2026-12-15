/**
 * GitHub / VS Code style diff: per-file cards with status badge, path, +/− and
 * the five-square bar; unified or side-by-side rows with old and new line
 * numbers and word-level highlights. Also the Claude-style changed-file list.
 * @module @deepseek-ai/dsh-client-ui-tinyloop/client/DiffView
 */

import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { confirmRevert, focusChange } from './changes-nav.ts'
import type { Panels } from './data.ts'
import type { TinyLoopChangedFile } from '../types.ts'
import { diffSquares, parseDiff, splitRows, type DiffLine } from './diff.ts'
import css from './diff.module.css'

/** Unified or side-by-side. */
export type DiffMode = 'unified' | 'split'

const MODE_KEY = 'tinyloop.diffMode'
const modeListeners = new Set<() => void>()

function readMode(): DiffMode {
  try {
    return globalThis.localStorage.getItem(MODE_KEY) === 'split' ? 'split' : 'unified'
  } catch {
    return 'unified'
  }
}

/** The diff layout the user picked last (kept across views and restarts). */
export function useDiffMode(): [DiffMode, (mode: DiffMode) => void] {
  const mode = useSyncExternalStore(
    (listener) => { modeListeners.add(listener); return () => { modeListeners.delete(listener) } },
    readMode,
    () => 'unified' as const,
  )
  const set = (next: DiffMode): void => {
    try { globalThis.localStorage.setItem(MODE_KEY, next) } catch { /* private mode */ }
    for (const listener of modeListeners) listener()
  }
  return [mode, set]
}

/** Status letter, as in VS Code's source control list. */
const LETTER: Record<TinyLoopChangedFile['status'], string> = { added: 'A', modified: 'M', deleted: 'D', unchanged: '·', unknown: '?' }

/** Split a path into its folder (dimmed) and file name (bold). */
export function FilePath({ path }: { path: string }) {
  const cut = path.lastIndexOf('/')
  return (
    <span className={css.path} title={path}>
      {cut >= 0 && <span className={css.dir}>{path.slice(0, cut + 1)}</span>}
      <span className={css.name}>{path.slice(cut + 1)}</span>
    </span>
  )
}

/** VS Code style status badge. */
export function StatusBadge({ status }: { status: TinyLoopChangedFile['status'] }) {
  return <span className={css.badge} data-status={status} title={status}>{LETTER[status]}</span>
}

/** +N −M and GitHub's five squares. */
export function DiffStat({ added, removed, squares = true }: { added: number | null; removed: number | null; squares?: boolean }) {
  if (added === null && removed === null) return null
  const parts = diffSquares(added ?? 0, removed ?? 0)
  return (
    <span className={css.fileRowStats}>
      {added !== null && <span className={css.plus}>+{added}</span>}
      {removed !== null && <span className={css.minus}>−{removed}</span>}
      {squares && (
        <span className={css.squares} aria-hidden="true">
          {Array.from({ length: parts.add }, (_, i) => <i key={`a${i}`} data-k="add" />)}
          {Array.from({ length: parts.del }, (_, i) => <i key={`d${i}`} data-k="del" />)}
          {Array.from({ length: parts.none }, (_, i) => <i key={`n${i}`} />)}
        </span>
      )}
    </span>
  )
}

/** A line's text with its changed words marked. */
function Code({ line }: { line: DiffLine }) {
  if (line.changed === undefined || line.kind === 'context') return <>{line.text === '' ? ' ' : line.text}</>
  const [start, end] = line.changed
  return (
    <>
      {line.text.slice(0, start)}
      <span className={css.word} data-kind={line.kind}>{line.text.slice(start, end)}</span>
      {line.text.slice(end)}
    </>
  )
}

const SIGN = { add: '+', del: '−', context: ' ' } as const

function Gap({ count, cols }: { count: number; cols: number }) {
  if (count <= 0) return null
  return (
    <tr className={css.gap}>
      <td colSpan={cols}><span className={css.gapButton}>⋯ {count} unchanged line{count === 1 ? '' : 's'}</span></td>
    </tr>
  )
}

/**
 * One file's diff in the chosen layout.
 * @param props - the `git diff` text, the layout, and whether long lines wrap.
 * @returns the table.
 */
export function DiffTable({ text, mode, wrap = false }: { text: string; mode: DiffMode; wrap?: boolean }) {
  const parsed = useMemo(() => parseDiff(text), [text])
  if (parsed.binary) return <div className={css.note}>Binary file; no line diff.</div>
  if (parsed.hunks.length === 0) return <div className={css.note}>No line changes.</div>
  const tableClass = `${css.table} ${wrap ? css.wrap : ''} ${mode === 'split' ? css.split : ''}`
  if (mode === 'unified') {
    return (
      <div className={css.scroll}>
        <table className={tableClass}>
          <colgroup><col style={{ width: 48 }} /><col style={{ width: 48 }} /><col style={{ width: 18 }} /><col /></colgroup>
          <tbody>
            {parsed.hunks.map((hunk, h) => (
              <HunkRows key={h} cols={4} hidden={hunk.hiddenBefore} header={`@@ -${hunk.oldStart} +${hunk.newStart} @@ ${hunk.header}`}>
                {hunk.lines.map((line, i) => (
                  <tr key={i} className={css.row} data-kind={line.kind}>
                    <td className={css.num}>{line.oldNo ?? ''}</td>
                    <td className={css.num}>{line.newNo ?? ''}</td>
                    <td className={css.sign}>{SIGN[line.kind]}</td>
                    <td className={css.code}><Code line={line} /></td>
                  </tr>
                ))}
              </HunkRows>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  return (
    <div className={css.scroll}>
      <table className={tableClass}>
        <colgroup><col style={{ width: 48 }} /><col /><col style={{ width: 48 }} /><col /></colgroup>
        <tbody>
          {parsed.hunks.map((hunk, h) => (
            <HunkRows key={h} cols={4} hidden={hunk.hiddenBefore} header={`@@ -${hunk.oldStart} +${hunk.newStart} @@ ${hunk.header}`}>
              {splitRows(hunk.lines).map((row, i) => {
                const left = row.left?.kind === 'context' ? 'context' : row.left === null ? 'empty' : 'del'
                const right = row.right?.kind === 'context' ? 'context' : row.right === null ? 'empty' : 'add'
                return (
                  <tr key={i} className={css.row}>
                    <td className={`${css.num} ${css.numCell}`} data-kind={left}>{row.left?.oldNo ?? ''}</td>
                    <td className={`${css.code} ${css.cell}`} data-kind={left}>{row.left !== null && <Code line={row.left} />}</td>
                    <td className={`${css.num} ${css.numCell}`} data-kind={right}>{row.right?.newNo ?? ''}</td>
                    <td className={`${css.code} ${css.cell}`} data-kind={right}>{row.right !== null && <Code line={row.right} />}</td>
                  </tr>
                )
              })}
            </HunkRows>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HunkRows({ cols, hidden, header, children }: { cols: number; hidden: number; header: string; children: ReactNode }) {
  return (
    <>
      <Gap count={hidden} cols={cols} />
      <tr className={css.hunk}><td colSpan={cols}>{header.trim()}</td></tr>
      {children}
    </>
  )
}

/**
 * The layout switch (Unified / Split).
 * @returns the segmented control.
 */
export function DiffModeSwitch() {
  const [mode, setMode] = useDiffMode()
  return (
    <span className={css.segmented} role="group" aria-label="Diff layout">
      <button type="button" aria-pressed={mode === 'unified'} onClick={() => { setMode('unified') }}>Unified</button>
      <button type="button" aria-pressed={mode === 'split'} onClick={() => { setMode('split') }}>Split</button>
    </span>
  )
}

/**
 * One file card: sticky header (chevron, badge, path, stats, Wrap and Revert) and its diff.
 * @param props - the file, its diff text (null while loading), open state and the actions by path.
 * @returns the card.
 */
export function DiffFileCard({ file, text, open, busy, onToggle, onRevert }: {
  file: TinyLoopChangedFile
  text: string | null
  open: boolean
  busy: boolean
  onToggle: (path: string) => void
  onRevert: (path: string) => void
}) {
  const [mode] = useDiffMode()
  const [wrap, setWrap] = useState(false)
  return (
    <section className={css.file} data-open={open}>
      <div className={css.fileHead} onClick={() => { onToggle(file.path) }} role="button" aria-expanded={open}>
        <svg className={css.chev} viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M4 6l4 4 4-4z" /></svg>
        <StatusBadge status={file.status} />
        <FilePath path={file.path} />
        <DiffStat added={file.added} removed={file.removed} />
        <span onClick={(event) => { event.stopPropagation() }} className={css.headActions}>
          <button type="button" className={css.ghost} aria-pressed={wrap} onClick={() => { setWrap(v => !v) }} title="Wrap long lines">Wrap</button>
          <button type="button" className={css.ghost} disabled={busy} onClick={() => { onRevert(file.path) }}>Revert</button>
        </span>
      </div>
      {open && (text === null ? <div className={css.note}>Loading diff…</div> : <DiffTable text={text} mode={mode} wrap={wrap} />)}
    </section>
  )
}

/**
 * Claude-desktop style changed-file rows: badge, folder + name, +/−; a click opens the
 * file in the Changes view, the hover button reverts it.
 * @param props - the chat, its files and whether its folder is a git repository.
 * @returns the list.
 */
export function ChangedFileList({ files, panels, sessionId, isRepo }: {
  files: readonly TinyLoopChangedFile[]
  panels: Panels
  sessionId: string
  isRepo: boolean
}) {
  return (
    <div className={css.fileList}>
      {files.map(file => (
        <button key={file.path} type="button" className={css.fileRow} onClick={() => { focusChange(file.path) }} title={`${file.path} — open the diff`}>
          <StatusBadge status={file.status} />
          <FilePath path={file.path} />
          <DiffStat added={file.added} removed={file.removed} squares={false} />
          <span
            className={`${css.ghost} ${css.fileRowRevert}`}
            role="button"
            tabIndex={0}
            title="Revert this file"
            onClick={(event) => { event.stopPropagation(); void confirmRevert(panels, sessionId, [file.path], isRepo) }}
          >↺</span>
        </button>
      ))}
    </div>
  )
}
