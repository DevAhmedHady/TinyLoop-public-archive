/**
 * Which shell runs the shell tool on this machine, and how to start it.
 * Windows: Windows PowerShell (always installed), PowerShell 7 or Git Bash.
 * Linux and macOS: bash, or POSIX sh where bash is missing (Alpine, BusyBox).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type ShellKind = 'powershell' | 'pwsh' | 'bash' | 'sh';
export const SHELL_KINDS: readonly ShellKind[] = ['powershell', 'pwsh', 'bash', 'sh'];
export type OsName = 'Windows' | 'macOS' | 'Linux';

export function osName(platform: NodeJS.Platform = process.platform): OsName {
  return platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux';
}

/** True when `exe` starts and exits 0 with `args`. */
function runs(exe: string, args: string[]): boolean {
  try {
    return spawnSync(exe, args, { windowsHide: true, stdio: 'ignore', timeout: 10_000 }).status === 0;
  } catch {
    return false;
  }
}

/**
 * The shell `auto` means. Windows PowerShell on Windows keeps the existing
 * prompt bytes; elsewhere bash, else sh.
 * @param platform - the OS to choose for.
 * @param has - whether a shell program can be started (injected by tests).
 */
export function detectShell(platform: NodeJS.Platform = process.platform, has: (exe: string) => boolean = (e) => runs(e, ['-c', 'exit 0'])): ShellKind {
  if (platform === 'win32') return 'powershell';
  return has('bash') ? 'bash' : 'sh';
}

const bashCache = new Map<string, string>();

/**
 * Git Bash on Windows. A bare `bash` there often resolves to
 * C:\Windows\System32\bash.exe, the WSL launcher, which runs the command in a
 * Linux distribution (or fails when none is installed), not in this folder's
 * Windows file system view. Look next to git first.
 * @param env - environment to read Program Files and PATH-derived git from.
 * @param exists - file check (injected by tests).
 * @param gitExe - where `git` is, if known (injected by tests).
 */
export function findGitBash(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = (p) => fs.existsSync(p),
  gitExe: string | null = whereGit(),
): string {
  const key = `${gitExe ?? ''}|${env['ProgramFiles'] ?? ''}`;
  const cached = bashCache.get(key);
  if (cached) return cached;
  const candidates: string[] = [];
  if (env['TINYLOOP_BASH']) candidates.push(env['TINYLOOP_BASH']);
  if (gitExe) {
    // <Git>\cmd\git.exe or <Git>\bin\git.exe or <Git>\mingw64\bin\git.exe
    let dir = path.win32.dirname(gitExe);
    for (let i = 0; i < 3; i++) {
      candidates.push(path.win32.join(dir, 'bin', 'bash.exe'));
      dir = path.win32.dirname(dir);
    }
  }
  for (const base of [env['ProgramFiles'], env['ProgramW6432'], env['ProgramFiles(x86)'], env['LOCALAPPDATA'] && path.win32.join(env['LOCALAPPDATA'], 'Programs')]) {
    if (base) candidates.push(path.win32.join(base, 'Git', 'bin', 'bash.exe'));
  }
  const found = candidates.find((c) => exists(c)) ?? 'bash';
  bashCache.set(key, found);
  return found;
}

function whereGit(): string | null {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('where.exe', ['git'], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l.toLowerCase().endsWith('.exe')) ?? null;
}

/**
 * Program that runs `kind` on `platform`. `powershell` outside Windows means
 * PowerShell 7 (`pwsh`), the only PowerShell there.
 */
export function shellExecutable(kind: ShellKind, platform: NodeJS.Platform = process.platform): string {
  switch (kind) {
    case 'powershell':
      return platform === 'win32' ? 'powershell.exe' : 'pwsh';
    case 'pwsh':
      return 'pwsh';
    case 'bash':
      return platform === 'win32' ? findGitBash() : 'bash';
    case 'sh':
      return platform === 'win32' ? findGitBash().replace(/bash\.exe$/i, 'sh.exe') : '/bin/sh';
  }
}

/** True when a locale value selects UTF-8. */
const isUtf8 = (v: string | undefined): boolean => v !== undefined && /utf-?8/i.test(v);

/**
 * Environment additions for the shell tool's child processes: no colors (the
 * model reads plain text) and, on Linux and macOS, a UTF-8 character type
 * when the locale is not UTF-8 already, so programs print non-ASCII text as
 * UTF-8 bytes, which is how the output is decoded.
 * @param platform - the OS of the child.
 * @param env - the environment the child inherits.
 */
export function platformShellEnv(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = { NO_COLOR: '1' };
  if (platform !== 'win32') {
    const effective = env['LC_ALL'] || env['LC_CTYPE'] || env['LANG'];
    if (!isUtf8(effective)) {
      if (env['LC_ALL']) out['LC_ALL'] = platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
      else out['LC_CTYPE'] = platform === 'darwin' ? 'UTF-8' : 'C.UTF-8';
    }
  }
  return out;
}

/**
 * Remove ANSI escape sequences (colors, cursor moves, OSC titles) some tools
 * print even without a terminal. They cost tokens and confuse the model.
 */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');
}

/**
 * Plain text from a terminal program's output: ANSI sequences removed and, in
 * each line, only the text after the last carriage return (progress bars
 * redraw a line with `\r`; only the final state is worth reading).
 * Expects `\r\n` already turned into `\n`.
 */
export function plainOutput(text: string): string {
  return stripAnsi(text)
    .split('\n')
    .map((line) => {
      const trimmed = line.replace(/\r+$/, '');
      const i = trimmed.lastIndexOf('\r');
      return i < 0 ? trimmed : trimmed.slice(i + 1);
    })
    .join('\n');
}
