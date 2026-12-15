/** shell(command, timeout_s?) — fresh shell process per call (plan §3): PowerShell, bash or sh (platform.ts). */
import { capText, spill } from './cap.js';
import { checkCommand } from './policy.js';
import { plainOutput, platformShellEnv, type ShellKind } from './platform.js';
import { decodeClixml, runProcess, shellCommand } from './proc.js';
import { fail, int, ok, str, type Tool } from './types.js';

export const SHELL_MAX_LINES = 200;
export const SHELL_MAX_CHARS = 8000;

export interface ShellRun {
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
}

/** Pagers off: a child that waits on `less` or `more` would hang until the timeout. */
export const SHELL_ENV: Readonly<Record<string, string>> = { GIT_PAGER: 'cat', PAGER: 'cat' };

/** `git` plus global options (`-C dir`, `-c k=v`, `--no-pager`) before the subcommand. */
const GIT = String.raw`\bgit(?:\.exe)?((?:\s+(?:-[Cc]\s+\S+|--?[\w-]+(?:=\S+)?))*)`;

/**
 * Make git help print text. Git for Windows shows `git <cmd> --help` and
 * `git help <cmd>` as a web page: the browser opens and the shell gets no
 * output, so the model retries. `git <cmd> -h` prints the usage text instead.
 * @param command - the command as the model wrote it.
 * @returns the command with help requests rewritten.
 */
export function textHelp(command: string): string {
  return command
    .replace(new RegExp(`${GIT}\\s+help\\s+(?!-)([\\w-]+)`, 'gi'), 'git$1 $2 -h')
    .replace(new RegExp(`${GIT}\\s+(?!-)([\\w-]+)\\s+--help\\b`, 'gi'), 'git$1 $2 -h');
}

/** Run a command with the configured shell; also used by the executor's verify. */
export async function runShell(
  shell: ShellKind,
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
  onOutput?: (text: string) => void,
): Promise<ShellRun> {
  const { command: exe, args } = shellCommand(shell, command);
  const env = { ...process.env, ...platformShellEnv(), ...SHELL_ENV };
  const opts = { cwd, timeoutMs, env, ...signal ? { signal } : {}, ...onOutput ? { onOutput } : {} };
  const r = await runProcess(exe, args, opts);
  return { output: plainOutput(decodeClixml(r.output.replace(/\r\n/g, '\n'))), exitCode: r.exitCode, timedOut: r.timedOut, aborted: r.aborted };
}

export const shellTool: Tool = {
  name: 'shell',
  async run(args, ctx) {
    const command = str(args, 'command')!;
    const timeoutS = Math.min(600, Math.max(1, int(args, 'timeout_s') ?? 120));
    const denied = process.env['TINYLOOP_UNSAFE'] === '1'
      ? null
      : checkCommand(command, ctx.workdir, ctx.config.denyExtra, ctx.config.denyDisabled);
    if (denied) return fail(`blocked by TinyLoop policy: ${denied}. Destructive or external commands are blocked by default; do not run this.`);
    const r = await runShell(ctx.config.shell, textHelp(command), ctx.workdir, timeoutS * 1000, ctx.signal, ctx.onOutput);
    const body = r.output.replace(/\n$/, '');
    const c = capText(body, { maxLines: SHELL_MAX_LINES, maxChars: SHELL_MAX_CHARS, keep: 'tail' });
    let text = c.text;
    let spillFile: string | undefined;
    if (c.truncated) {
      spillFile = spill(ctx.runDir, ctx.callLabel, 'shell', body);
      text = `[truncated: showing the last ${c.keptLines} of ${c.totalLines} lines; full output in ${spillFile}]\n${text}`;
    }
    const status = r.timedOut ? `timed out after ${timeoutS} s` : r.aborted ? 'aborted' : `exit code ${r.exitCode ?? 'unknown'}`;
    text = text === '' ? `(no output)\n${status}` : `${text}\n${status}`;
    const extra = spillFile ? { spillFile, mutated: true } : { mutated: true };
    return r.exitCode === 0 ? ok(text, extra) : { text, isError: false, ...extra };
  },
};
