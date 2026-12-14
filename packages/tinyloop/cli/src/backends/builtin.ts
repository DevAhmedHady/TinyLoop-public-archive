/** The built-in loop as a back end. */
import type { Config } from '../config.js';
import { createSession, runTurns, type Limits, type LoopEvents, type Session } from '../loop.js';
import { prefixFor } from '../prefix.js';
import type { ConversationOptions, FetchLike } from '../provider/chat.js';
import type { Backend, BackendSession, StepInput } from './types.js';

function wrap(s: Session, events: LoopEvents): BackendSession {
  const out: BackendSession = {
    result: s.result ?? 'model_error',
    finalText: s.finalText,
    turns: s.turns,
    totals: { ...s.totals },
    continue: async (msg: string, limits: Limits, signal?: AbortSignal) => wrap(await runTurns(s, msg, limits, signal, events), events),
  };
  if (s.error !== undefined) out.error = s.error;
  return out;
}

export class BuiltinBackend implements Backend {
  readonly name = 'builtin';
  get prefixSha256(): string {
    return prefixFor(this.config.shell).sha256;
  }

  constructor(
    private readonly config: Config,
    private readonly events: LoopEvents = {},
    private readonly fetchImpl?: FetchLike,
    /** API key and headers sent with each request (BYOK); never part of the body. */
    private readonly connection?: ConversationOptions,
  ) {}

  async start(input: StepInput): Promise<BackendSession> {
    const opts = {
      config: this.config,
      workdir: input.workdir,
      runDir: input.runDir,
      transcriptFile: input.transcriptFile,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(this.connection ? { connection: this.connection } : {}),
    };
    const s = createSession(opts);
    return wrap(await runTurns(s, input.firstUserMessage, input.limits, input.signal, this.events), this.events);
  }
}
