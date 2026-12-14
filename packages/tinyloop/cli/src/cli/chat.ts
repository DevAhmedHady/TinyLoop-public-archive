/** `tinyloop chat`: interactive conversation (TaskPlans/M1.md T1.7). */
import path from 'node:path';
import readline from 'node:readline';
import { connectionFor, type Config } from '../config.js';
import { readAgentsMd } from '../executor/first-message.js';
import { createSession, runTurns } from '../loop.js';

export async function chat(config: Config, workdir: string): Promise<number> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = path.join(workdir, '.tinyloop', 'chat', stamp);
  const session = createSession({ config, workdir, runDir, transcriptFile: path.join(runDir, 'transcript.jsonl'), connection: connectionFor(config) });
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  const limits = { maxTurns: 50, tokenBudget: 120_000, wallClockS: 3600 };
  process.stderr.write(`tinyloop chat in ${workdir} (model ${config.model}); /exit to quit\n`);
  let preface = config.agentsMd ? readAgentsMd(workdir) : null;
  rl.setPrompt('> ');
  // Piped input can end while a turn is running; the prompt must not be redrawn after that.
  let closed = false;
  rl.once('close', () => { closed = true; });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === '/exit' || text === '/quit') break;
    if (text === '') {
      rl.prompt();
      continue;
    }
    const controller = new AbortController();
    const onSigint = (): void => controller.abort();
    process.once('SIGINT', onSigint);
    const message = preface ? `${preface}\n\n${text}` : text;
    preface = null;
    await runTurns(session, message, limits, controller.signal, {
      onToolCall: (name, args, result) => {
        const summary = args ? JSON.stringify(args).slice(0, 120) : '';
        process.stderr.write(`  ${result.isError ? '!' : '·'} ${name} ${summary}\n`);
      },
    });
    process.removeListener('SIGINT', onSigint);
    if (session.finalText) process.stdout.write(`${session.finalText}\n`);
    const t = session.totals;
    process.stderr.write(`[${session.result}] turns ${session.turns} · context ${t.lastContext} · prompt ${t.prompt} (cached ${t.cached}) · output ${t.completion}${session.error ? ` · ${session.error}` : ''}\n`);
    if (!closed) rl.prompt();
  }
  rl.close();
  return 0;
}
