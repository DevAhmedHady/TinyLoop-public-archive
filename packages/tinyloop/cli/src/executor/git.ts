/** Thin git wrapper (TaskPlans/M2.md T2.3). Arguments are never passed through a shell. */
import { runProcess } from '../tools/proc.js';

export class GitError extends Error {}

export interface GitResult {
  code: number | null;
  out: string;
}

const BASE = ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false'];

export async function git(cwd: string, args: string[], allowFail = false): Promise<GitResult> {
  const r = await runProcess('git', [...BASE, ...args], {
    cwd,
    timeoutMs: 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  });
  const out = r.output.replace(/\r\n/g, '\n');
  if (!allowFail && r.exitCode !== 0) throw new GitError(`git ${args.join(' ')} failed (${r.exitCode}): ${out.trim().slice(0, 800)}`);
  return { code: r.exitCode, out };
}

export async function head(cwd: string): Promise<string> {
  return (await git(cwd, ['rev-parse', 'HEAD'])).out.trim();
}

/** Porcelain status lines, ignoring `.tinyloop/`. */
export async function statusLines(cwd: string): Promise<string[]> {
  const out = (await git(cwd, ['status', '--porcelain', '--untracked-files=all'])).out;
  return out.split('\n').filter((l) => l.trim() !== '' && !l.slice(3).startsWith('.tinyloop/'));
}

export async function isClean(cwd: string): Promise<boolean> {
  return (await statusLines(cwd)).length === 0;
}

/** Changed tracked files plus untracked files, relative, forward slashes. */
export async function changedFiles(cwd: string): Promise<string[]> {
  const tracked = (await git(cwd, ['diff', '--name-only', 'HEAD'])).out.split('\n');
  const untracked = (await git(cwd, ['ls-files', '--others', '--exclude-standard'])).out.split('\n');
  return [...new Set([...tracked, ...untracked].map((s) => s.trim()).filter(Boolean))].sort();
}

export async function branchExists(cwd: string, branch: string): Promise<boolean> {
  return (await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], true)).code === 0;
}

export async function isAncestor(cwd: string, commit: string, of: string): Promise<boolean> {
  return (await git(cwd, ['merge-base', '--is-ancestor', commit, of], true)).code === 0;
}

export async function resetHard(cwd: string, commit: string): Promise<void> {
  await git(cwd, ['reset', '--hard', '--quiet', commit]);
  await git(cwd, ['clean', '-fd', '--quiet', '-e', '.tinyloop/']);
}
