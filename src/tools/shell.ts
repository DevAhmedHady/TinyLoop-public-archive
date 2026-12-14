/** shell(command, timeout_s?) — fresh PowerShell process per call (plan §3). */
import { capText, spill } from './cap.js';
import { checkCommand } from './policy.js';
import { runProcess, shellCommand } from './proc.js';
import { fail, int, ok, str, type Tool } from './types.js';

export const SHELL_MAX_LINES = 200;
export const SHELL_MAX_CHARS = 8000;

export interface ShellRun {
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
}

/** Run a command with the configured shell; also used by the executor's verify. */
export async function runShell(
  shell: 'powershell' | 'pwsh' | 'bash',
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ShellRun> {
  const { command: exe, args } = shellCommand(shell, command);
  const opts = signal ? { cwd, timeoutMs, signal } : { cwd, timeoutMs };
  const r = await runProcess(exe, args, opts);
  return { output: r.output.replace(/\r\n/g, '\n'), exitCode: r.exitCode, timedOut: r.timedOut, aborted: r.aborted };
}

export const shellTool: Tool = {
  name: 'shell',
  async run(args, ctx) {
    const command = str(args, 'command')!;
    const timeoutS = Math.min(600, Math.max(1, int(args, 'timeout_s') ?? 120));
    const denied = process.env['TINYLOOP_UNSAFE'] === '1' ? null : checkCommand(command, ctx.workdir, ctx.config.denyExtra);
    if (denied) return fail(`blocked by TinyLoop policy: ${denied}. The harness handles git and cleanup; do not run this.`);
    const r = await runShell(ctx.config.shell, command, ctx.workdir, timeoutS * 1000, ctx.signal);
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
