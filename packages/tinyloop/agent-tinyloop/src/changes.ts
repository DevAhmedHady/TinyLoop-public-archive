/**
 * Files a TinyLoop session changed, with their diffs (TinyLoop GUI redesign).
 * The set is the paths TinyLoop's `write` and `edit` tools touched, read from
 * the session transcript; counts and diffs come from git when the working
 * folder is a repository. Revert restores those files from HEAD (tracked) or
 * deletes them (new files), and only those files.
 * @module @deepseek-ai/dsh-agent-tinyloop/changes
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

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
  if (!info.isRepo) {
    return paths.map(path => ({ path, added: null, removed: null, status: existsSync(join(workdir, path)) ? 'unknown' : 'deleted' }))
  }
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
  const untracked = new Set((await git(workdir, ['ls-files', '--others', '--exclude-standard', '--', ...targets])).split('\n').filter(Boolean))
  const tracked = targets.filter(p => !untracked.has(p))
  if (tracked.length > 0) await git(workdir, ['checkout', 'HEAD', '--', ...tracked])
  for (const p of untracked) rmSync(join(workdir, p), { force: true })
  return targets
}
