/**
 * Files a TinyLoop session changed, with their diffs (TinyLoop GUI redesign).
 * The set is the paths TinyLoop's `write` and `edit` tools touched, read from
 * the session transcript; counts and diffs come from git when the working
 * folder is a repository. Revert restores those files from HEAD (tracked) or
 * deletes them (new files), and only those files.
 * @module @deepseek-ai/dsh-agent-tinyloop/changes
 */

import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const NULL_FILE = process.platform === 'win32' ? 'NUL' : '/dev/null'
/** Files bigger than this get no baseline copy (their diff shows as unknown outside git). */
const BASELINE_MAX_BYTES = 8 * 1024 * 1024

/** One recorded original: whether the file existed before the session first wrote it, and its copy. */
interface BaselineEntry {
  readonly existed: boolean
  readonly copy: string | null
}

function baselineDir(transcriptFile: string): string {
  return join(dirname(transcriptFile), 'baseline')
}

function readBaselines(transcriptFile: string): Record<string, BaselineEntry> {
  const file = join(baselineDir(transcriptFile), 'index.json')
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, BaselineEntry>
  } catch {
    return {}
  }
}

/**
 * Keep a file's original content the first time the session writes it, so changes can be
 * counted, diffed and reverted in folders that are not git repositories (Claude-style checkpoints).
 * Call it just before a write/edit runs. Later writes to the same path keep the first original.
 * @param transcriptFile - the session transcript (the baseline lives beside it).
 * @param workdir - the session's working folder.
 * @param file - the path the tool call names.
 */
export function recordBaseline(transcriptFile: string, workdir: string, file: string): void {
  const path = normal(workdir, file)
  if (path === undefined) return
  const index = readBaselines(transcriptFile)
  if (index[path] !== undefined) return
  const full = join(workdir, path)
  const dir = baselineDir(transcriptFile)
  mkdirSync(dir, { recursive: true })
  let entry: BaselineEntry = { existed: false, copy: null }
  if (existsSync(full)) {
    const copy = statSync(full).size <= BASELINE_MAX_BYTES ? `${Object.keys(index).length + 1}.orig` : null
    if (copy !== null) copyFileSync(full, join(dir, copy))
    entry = { existed: true, copy }
  }
  writeFileSync(join(dir, 'index.json'), `${JSON.stringify({ ...index, [path]: entry }, null, 1)}\n`)
}

/** `git diff --no-index` exits 1 when the files differ; its output is still the answer. */
async function gitNoIndex(cwd: string, args: string[]): Promise<string> {
  return git(cwd, ['diff', '--no-index', ...args]).catch((error: unknown) => (error as { stdout?: string }).stdout ?? '')
}

/** The two sides of a baseline comparison, or null when the original was not kept. */
interface BaselineSides {
  readonly before: string
  readonly after: string
  readonly existed: boolean
  readonly exists: boolean
}

function baselineSides(transcriptFile: string, workdir: string, path: string): BaselineSides | null {
  const entry = readBaselines(transcriptFile)[path]
  if (entry === undefined || (entry.existed && entry.copy === null)) return null
  const full = join(workdir, path)
  return {
    before: entry.existed && entry.copy !== null ? join(baselineDir(transcriptFile), entry.copy) : NULL_FILE,
    after: existsSync(full) ? full : NULL_FILE,
    existed: entry.existed,
    exists: existsSync(full),
  }
}

/** Changed files outside git, measured against the recorded originals. */
async function baselineChanges(transcriptFile: string, workdir: string, paths: readonly string[]): Promise<ChangedFile[]> {
  return Promise.all(paths.map(async (path): Promise<ChangedFile> => {
    const sides = baselineSides(transcriptFile, workdir, path)
    if (sides === null) return { path, added: null, removed: null, status: existsSync(join(workdir, path)) ? 'unknown' : 'deleted' }
    const line = (await gitNoIndex(workdir, ['--numstat', '--', sides.before, sides.after])).split('\n')[0] ?? ''
    const [a, r] = line.split('\t')
    const added = a === undefined || a === '' ? 0 : a === '-' ? null : Number(a)
    const removed = r === undefined || r === '' ? 0 : r === '-' ? null : Number(r)
    const status = !sides.exists ? (sides.existed ? 'deleted' : 'unchanged') : !sides.existed ? 'added' : added === 0 && removed === 0 ? 'unchanged' : 'modified'
    return { path, added, removed, status }
  }))
}

/** One changed file. */
export interface ChangedFile {
  /** Path relative to the working folder, forward slashes. */
  readonly path: string
  readonly added: number | null
  readonly removed: number | null
  /** `modified`, `added` (untracked or new), `deleted`, or `unchanged` (edited back to HEAD). */
  readonly status: 'modified' | 'added' | 'deleted' | 'unchanged' | 'unknown'
}

/** Working-folder facts for the chat header. */
export interface WorkdirInfo {
  readonly workdir: string
  readonly branch: string | null
  readonly isRepo: boolean
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
  return stdout
}

function normal(workdir: string, file: string): string | undefined {
  const full = isAbsolute(file) ? file : resolve(workdir, file)
  const rel = relative(workdir, full)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return rel.split('\\').join('/')
}

/** Paths the session's write/edit tool calls touched, in first-touch order. */
export function touchedPaths(transcriptFile: string, workdir: string): string[] {
  if (!existsSync(transcriptFile)) return []
  const seen = new Set<string>()
  for (const raw of readFileSync(transcriptFile, 'utf8').split('\n')) {
    if (!raw.includes('"type":"tool"')) continue
    try {
      const line = JSON.parse(raw) as { name?: unknown; arguments?: unknown; isError?: unknown }
      if ((line.name !== 'write' && line.name !== 'edit') || line.isError === true || typeof line.arguments !== 'string') continue
      const args = JSON.parse(line.arguments) as { path?: unknown }
      const path = typeof args.path === 'string' ? normal(workdir, args.path) : undefined
      if (path !== undefined) seen.add(path)
    } catch { /* skip */ }
  }
  return [...seen]
}

/** Branch and repository facts. */
export async function workdirInfo(workdir: string): Promise<WorkdirInfo> {
  try {
    const branch = (await git(workdir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    return { workdir, branch: branch === '' ? null : branch, isRepo: true }
  } catch {
    return { workdir, branch: null, isRepo: false }
  }
}

/** Changed files with line counts. */
export async function changedFiles(transcriptFile: string, workdir: string): Promise<ChangedFile[]> {
  const paths = touchedPaths(transcriptFile, workdir)
  if (paths.length === 0) return []
  const info = await workdirInfo(workdir)
  if (!info.isRepo) return baselineChanges(transcriptFile, workdir, paths)
  const numstat = new Map<string, [number | null, number | null]>()
  try {
    for (const line of (await git(workdir, ['diff', '--numstat', 'HEAD', '--', ...paths])).split('\n')) {
      const [a, r, file] = line.split('\t')
      if (file !== undefined) numstat.set(file, [a === '-' ? null : Number(a), r === '-' ? null : Number(r)])
    }
  } catch { /* no HEAD yet */ }
  const untracked = new Set((await git(workdir, ['ls-files', '--others', '--exclude-standard', '--', ...paths]).catch(() => ''))
    .split('\n').filter(Boolean))
  return paths.map((path): ChangedFile => {
    if (untracked.has(path)) {
      const lines = existsSync(join(workdir, path)) ? readFileSync(join(workdir, path), 'utf8').split('\n').length : 0
      return { path, added: lines, removed: 0, status: 'added' }
    }
    const counts = numstat.get(path)
    if (counts === undefined) return { path, added: 0, removed: 0, status: 'unchanged' }
    return { path, added: counts[0], removed: counts[1], status: existsSync(join(workdir, path)) ? 'modified' : 'deleted' }
  })
}

/** Unified diff of one changed file against HEAD (new files diff against empty). */
export async function fileDiff(transcriptFile: string, workdir: string, path: string): Promise<string> {
  if (!touchedPaths(transcriptFile, workdir).includes(path)) throw new Error(`tinyloop: ${path} is not a file this session changed`)
  if (!(await workdirInfo(workdir)).isRepo) {
    const sides = baselineSides(transcriptFile, workdir, path)
    if (sides === null) return ''
    // Name both sides after the file, like git does inside a repository.
    return (await gitNoIndex(workdir, ['--', sides.before, sides.after]))
      .replace(/^(diff --git ).*$/mu, `$1a/${path} b/${path}`)
      .replace(/^--- (?!\/dev\/null).*$/mu, `--- a/${path}`)
      .replace(/^\+\+\+ (?!\/dev\/null).*$/mu, `+++ b/${path}`)
  }
  const untracked = (await git(workdir, ['ls-files', '--others', '--exclude-standard', '--', path]).catch(() => '')).trim() !== ''
  if (untracked) {
    return git(workdir, ['diff', '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', path])
      .catch((error: unknown) => (error as { stdout?: string }).stdout ?? '')
  }
  return git(workdir, ['diff', 'HEAD', '--', path])
}

/**
 * Restore files this session changed: tracked files from HEAD, new files deleted.
 * @returns the paths restored.
 */
export async function revertFiles(transcriptFile: string, workdir: string, paths: readonly string[]): Promise<string[]> {
  const allowed = new Set(touchedPaths(transcriptFile, workdir))
  const targets = paths.filter(p => allowed.has(p))
  if (targets.length === 0) return []
  if (!(await workdirInfo(workdir)).isRepo) {
    // Outside git: put the recorded originals back; files the session created are deleted.
    const done: string[] = []
    for (const p of targets) {
      const sides = baselineSides(transcriptFile, workdir, p)
      if (sides === null) continue
      const full = join(workdir, p)
      if (sides.existed) copyFileSync(sides.before, full)
      else rmSync(full, { force: true })
      done.push(p)
    }
    return done
  }
  const untracked = new Set((await git(workdir, ['ls-files', '--others', '--exclude-standard', '--', ...targets])).split('\n').filter(Boolean))
  const tracked = targets.filter(p => !untracked.has(p))
  if (tracked.length > 0) await git(workdir, ['checkout', 'HEAD', '--', ...tracked])
  for (const p of untracked) rmSync(join(workdir, p), { force: true })
  return targets
}
