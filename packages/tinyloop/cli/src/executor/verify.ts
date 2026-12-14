/** Executor-run verification and scope check (plan §6.3 steps 4–6, TaskPlans/M2.md T2.4). */
import type { Config } from '../config.js';
import { runShell } from '../tools/shell.js';
import { changedFiles } from './git.js';
import { matchesAny } from './glob-match.js';

export const VERIFY_TAIL_LINES = 60;

export interface VerifyOutcome {
  command: string;
  exit: number | null;
  timedOut: boolean;
  seconds: number;
  tail: string;
}

export interface CheckResult {
  ok: boolean;
  kind: 'ok' | 'verify_failed' | 'scope_violation';
  verify: VerifyOutcome[];
  outside: string[];
  files: string[];
  /** Message for the repair turn. */
  feedback: string;
}

export function tail(text: string, lines = VERIFY_TAIL_LINES): string {
  const all = text.replace(/\n$/, '').split('\n');
  return all.slice(-lines).join('\n');
}

export async function runVerify(config: Config, workdir: string, commands: string[], timeoutS: number, signal?: AbortSignal): Promise<VerifyOutcome[]> {
  const out: VerifyOutcome[] = [];
  for (const command of commands) {
    const started = Date.now();
    const r = await runShell(config.shell, command, workdir, timeoutS * 1000, signal);
    out.push({ command, exit: r.exitCode, timedOut: r.timedOut, seconds: (Date.now() - started) / 1000, tail: tail(r.output) });
    if (r.exitCode !== 0) break; // later commands usually depend on earlier ones
  }
  return out;
}

export async function checkStep(
  config: Config,
  workdir: string,
  commands: string[],
  allowedPaths: string[],
  timeoutS: number,
  signal?: AbortSignal,
): Promise<CheckResult> {
  const files = await changedFiles(workdir);
  const outside = files.filter((f) => !matchesAny(f, allowedPaths));
  if (outside.length > 0) {
    return {
      ok: false,
      kind: 'scope_violation',
      verify: [],
      outside,
      files,
      feedback: `These files are outside the allowed paths for this step:\n${outside.map((f) => `- ${f}`).join('\n')}\nRevert your changes to them (restore their original content or delete new files), keep the changes inside: ${allowedPaths.join(', ')}.`,
    };
  }
  const verify = await runVerify(config, workdir, commands, timeoutS, signal);
  const failed = verify.find((v) => v.exit !== 0);
  if (!failed) return { ok: true, kind: 'ok', verify, outside: [], files, feedback: '' };
  const why = failed.timedOut ? `timed out after ${timeoutS} s` : `exit code ${failed.exit}`;
  return {
    ok: false,
    kind: 'verify_failed',
    verify,
    outside: [],
    files,
    feedback: `Verification failed.\nCommand: ${failed.command}\nResult: ${why}\nLast ${VERIFY_TAIL_LINES} lines of output:\n${failed.tail}\n\nFix the problem, then finish with a short summary.`,
  };
}
