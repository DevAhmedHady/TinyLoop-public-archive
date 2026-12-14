/**
 * pi and stock dsh as child processes (plan §6.6, TaskPlans/M3.md T3.2).
 * Token usage is not taken from their output: the benchmark reads it from the
 * proxy log, so every harness is measured the same way.
 * Command placeholders: {message_file}, {message}, {workdir}, {base_url}.
 */
import fs from 'node:fs';
import path from 'node:path';
import { runProcess } from '../tools/proc.js';
import type { Backend, BackendSession, StepInput } from './types.js';

export class ExternalBackend implements Backend {
  readonly prefixSha256 = null;

  constructor(
    readonly name: string,
    private readonly command: string[],
    private readonly baseUrl = '',
  ) {
    if (command.length === 0) throw new Error(`${name}: command is empty`);
  }

  async start(input: StepInput): Promise<BackendSession> {
    fs.mkdirSync(input.runDir, { recursive: true });
    const messageFile = path.join(input.runDir, `${path.basename(input.transcriptFile, '.jsonl')}.message.md`);
    fs.writeFileSync(messageFile, input.firstUserMessage);
    const sub = (a: string): string => a.replaceAll('{message_file}', messageFile).replaceAll('{workdir}', input.workdir).replaceAll('{base_url}', this.baseUrl).replaceAll('{message}', input.firstUserMessage);
    const [exe, ...args] = this.command.map(sub);
    const env = { ...process.env, TINYLOOP_BASE_URL: this.baseUrl, OPENAI_BASE_URL: this.baseUrl };
    const opts = { cwd: input.workdir, timeoutMs: input.limits.wallClockS * 1000, env };
    const r = await runProcess(exe!, args, input.signal ? { ...opts, signal: input.signal } : opts);
    fs.writeFileSync(input.transcriptFile.replace(/\.jsonl$/, '.log'), r.output);
    const session: BackendSession = {
      result: r.timedOut ? 'timeout' : r.aborted ? 'aborted' : r.exitCode === 0 ? 'final' : 'model_error',
      finalText: r.output.trim().slice(-300),
      turns: 0,
      totals: { prompt: 0, cached: 0, completion: 0, lastContext: 0 },
    };
    if (r.exitCode !== 0 && !r.timedOut) session.error = `${this.name} exited with ${r.exitCode}`;
    return session;
  }
}
