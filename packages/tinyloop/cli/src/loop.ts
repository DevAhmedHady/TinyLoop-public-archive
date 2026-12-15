/**
 * One conversation under limits (plan §3.2, §5.3; TaskPlans/M1.md T1.6 and
 * M4.md T4.1, T4.2). Harness notes are always user-role messages.
 */
import path from 'node:path';
import type { Config } from './config.js';
import { callKey, NearRepeatGuard, ProgressGuard, REPEAT_WARNING, RepeatGuard } from './guards.js';
import { prefixFor, TOOL_NAMES, type Prefix, type ToolName } from './prefix.js';
import { Conversation, ModelError, PrefixBrokenError, type AssistantTurn, type ConversationOptions, type FetchLike, type StreamDelta } from './provider/chat.js';
import { extractTextToolCalls, parseArguments, type RawToolCall } from './provider/toolcalls.js';
import { globalCap } from './tools/cap.js';
import { TOOL_SIGNATURES, TOOLS } from './tools/index.js';
import { PathError } from './tools/paths.js';
import { ToolArgError, type AskUserAnswer, type AskUserQuestion, type TodoItem, type ToolContext, type ToolResult } from './tools/types.js';
import { Transcript } from './transcript.js';
import { compactHistory, DEFAULT_KEEP_RECENT_TOKENS, DEFAULT_RESERVE_TOKENS, estimateAll, estimateTokens } from './compaction.js';
export { CompactionError } from './compaction.js';

export const MAX_CALLS_PER_TURN = 4;
/** Last line of a call the user skipped (the UI matches it). */
export const SKIPPED_TEXT = 'skipped by the user: do not run this again; continue the task another way or ask the user.';
/** Sub-agent limits: generous, since a local model needs many small steps. */
export const SUBAGENT_MAX_TURNS = 60;
export const SUBAGENT_WALL_CLOCK_S = 1200;
/** Minimum stored messages before automatic compaction runs. */
export const MIN_COMPACT_MESSAGES = 4;
/** Maximum automatic compactions in one `runTurns` call (a runaway safety net, not a budget). */
export const MAX_COMPACTIONS_PER_RUN = 50;
/** Pattern matching server errors caused by exceeding the model's context window. */
const OVERFLOW_RE = /context.{0,24}(length|window|size|limit|exceed)|too many tokens|maximum context|n_ctx|kv.?cache|prompt is too long|exceeds? the (available|maximum)|too long for/i;

export type LoopResult = 'final' | 'max_turns' | 'budget_exceeded' | 'timeout' | 'model_error' | 'stuck' | 'aborted';
/** Copilot-style chat mode: `agent` (full tools), `plan` (read-only planning), `ask` (read-only Q&A). */
export type ChatMode = 'agent' | 'plan' | 'ask';

export interface Limits {
  /** Model requests per user message; 0 or less means no cap (Pi has none). */
  maxTurns: number;
  /** Largest context to use, in tokens; the model's window caps it further. */
  tokenBudget: number;
  wallClockS: number;
  /** Automatically compact history (Pi-style); defaults to `true`. */
  autoCompact?: boolean;
  /** Active model's context window in tokens (from server or config); defaults to `tokenBudget`. */
  contextWindow?: number;
  /** Headroom left below the window before compacting (Pi `reserveTokens`, default 16,384). */
  reserveTokens?: number;
  /** Recent tokens kept verbatim after compaction (Pi `keepRecentTokens`, default 20,000). */
  keepRecentTokens?: number;
}

export interface Totals {
  prompt: number;
  cached: number;
  completion: number;
  /** prompt + completion of the latest request: the conversation's size. */
  lastContext: number;
}

/** What one compaction did. */
export interface CompactInfo {
  reason: 'threshold' | 'overflow' | 'manual';
  beforeMessages: number;
  beforeTokens: number;
  afterTokens: number;
  summarized: number;
  kept: number;
  summary: string;
}

export interface LoopEvents {
  /** A request is about to be sent (one model step). */
  onRequest?(turn: number): void;
  /** Live pieces of the assistant reply while it streams. */
  onDelta?(delta: StreamDelta): void;
  /** A tool call is about to run (index in this turn's calls). */
  onToolStart?(call: RawToolCall, index: number): void;
  /** The loop added a harness note as a user message (cut-off, empty reply, text-fallback results). */
  onNote?(text: string): void;
  onText?(text: string): void;
  /** Live output of a running shell call (display only; not sent to the model). */
  onToolOutput?(call: RawToolCall, text: string): void;
  /** A tool call finished; `text` is what the model sees (capped, `error: ` prefixed on failure). */
  onToolCall?(name: string, args: Record<string, unknown> | null, result: ToolResult, call: RawToolCall, index: number, text: string): void;
  onTurn?(turn: AssistantTurn): void;
  /** Compaction is starting (the UI can show it). */
  onCompactStart?(reason: CompactInfo['reason']): void;
  /** History was compacted; the caller should persist the new snapshot. */
  onCompact?(info: CompactInfo): void;
  /** Polled before each request: true asks for a compaction now (the user clicked Compact mid-run). */
  compactRequested?(): boolean;
}

export interface Session {
  conversation: Conversation;
  config: Config;
  workdir: string;
  runDir: string;
  transcript: Transcript;
  readFiles: Set<string>;
  todos: TodoItem[];
  mode: ChatMode;
  subagents: boolean;
  askUser?: (questions: readonly AskUserQuestion[], signal: AbortSignal) => Promise<AskUserAnswer[]>;
  startSession?: (title: string, task: string) => Promise<string>;
  fetchImpl?: FetchLike;
  connection?: ConversationOptions;
  turns: number;
  totals: Totals;
  /** Stored message count when `totals.lastContext` was measured (Pi: usage + trailing estimate). */
  usageAt: number;
  /** The tool call running now, so the user can skip it (skipCall). */
  current?: { id: string; controller: AbortController; skipped: boolean } | undefined;
  result: LoopResult | null;
  finalText: string;
  error?: string;
  repeat: RepeatGuard;
  nearRepeat: NearRepeatGuard;
  progress: ProgressGuard;
  emptyNudged: boolean;
}

export interface StartOptions {
  config: Config;
  workdir: string;
  runDir: string;
  transcriptFile: string | null;
  prefix?: Prefix;
  fetchImpl?: FetchLike;
  /** Auth and headers; they never change the request body. */
  connection?: ConversationOptions;
  /** Saved {@link Conversation.snapshot} to continue (resume). */
  restore?: readonly string[];
  /** Chat mode (`agent`, `plan`, or `ask`); defaults to `agent`. */
  mode?: ChatMode;
  /** Allow the `subagent` tool to spawn isolated child sessions; defaults to `false`. */
  subagents?: boolean;
  /** Interactive question handler powering `ask_user`. */
  askUser?: (questions: readonly AskUserQuestion[], signal: AbortSignal) => Promise<AskUserAnswer[]>;
  /** Sub-session starter powering `new_session` (desktop app only). */
  startSession?: (title: string, task: string) => Promise<string>;
}

export const NOTE_CUT_OFF =
  'Your tool call was cut off. Repeat it in smaller pieces; for a large write, write part of the file and add the rest with edit.';
export const NOTE_EMPTY = 'Continue with the task, or give your final summary.';

export function createSession(opts: StartOptions): Session {
  return {
    conversation: newConversation(opts),
    config: opts.config,
    workdir: opts.workdir,
    runDir: opts.runDir,
    transcript: new Transcript(opts.transcriptFile),
    readFiles: new Set(),
    todos: [],
    mode: opts.mode ?? 'agent',
    subagents: opts.subagents ?? false,
    ...(opts.askUser ? { askUser: opts.askUser } : {}),
    ...(opts.startSession ? { startSession: opts.startSession } : {}),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.connection ? { connection: opts.connection } : {}),
    turns: 0,
    totals: { prompt: 0, cached: 0, completion: 0, lastContext: 0 },
    usageAt: 0,
    result: null,
    finalText: '',
    repeat: new RepeatGuard(),
    nearRepeat: new NearRepeatGuard(),
    progress: new ProgressGuard(),
    emptyNudged: false,
  };
}

function newConversation(opts: StartOptions): Conversation {
  const c = new Conversation(opts.config, opts.prefix ?? prefixFor(opts.config.shell), opts.fetchImpl, opts.connection);
  if (opts.restore) c.restore(opts.restore);
  return c;
}

/** Add a user message and run until a final answer or a limit. */
export async function runTurns(
  s: Session,
  userMessage: string,
  limits: Limits,
  signal?: AbortSignal,
  events: LoopEvents = {},
): Promise<Session> {
  s.conversation.addUser(userMessage);
  s.result = null;
  s.finalText = '';
  delete s.error;
  const deadline = Date.now() + limits.wallClockS * 1000;
  const startTurns = s.turns;
  const wall = AbortSignal.timeout(Math.max(1, limits.wallClockS * 1000));
  const combined = signal ? AbortSignal.any([signal, wall]) : wall;
  let compactions = 0;
  /** Message count right after the last compaction attempt; no retry until history grows. */
  let attemptedAt = -1;
  let overflowRetried = false;

  const compactNow = async (reason: CompactInfo['reason'], keep?: number): Promise<'ok' | 'none' | 'failed' | 'stop'> => {
    attemptedAt = s.conversation.messageCount;
    events.onCompactStart?.(reason);
    try {
      let info = await compactSession(s, combined, events, undefined, keep ?? keepRecentBudget(limits), reason, effectiveWindow(limits));
      // Over the window with a tail that keeps everything: keep only the latest step.
      if (info === null && (reason === 'overflow' || contextTokens(s) > effectiveWindow(limits))) {
        info = await compactSession(s, combined, events, undefined, 0, reason, effectiveWindow(limits));
      }
      if (signal?.aborted || wall.aborted) return 'stop';
      if (info === null) return 'none';
      compactions++;
      attemptedAt = s.conversation.messageCount;
      return 'ok';
    } catch (err) {
      if (signal?.aborted || wall.aborted) return 'stop';
      const msg = err instanceof Error ? err.message : String(err);
      s.transcript.write('compact_failed', { turn: s.turns, reason, error: msg });
      events.onNote?.(`Compaction failed: ${msg}`);
      s.error = `compaction failed: ${msg}`;
      return 'failed';
    }
  };

  while (s.result === null) {
    if (signal?.aborted) return finish(s, 'aborted');
    if (Date.now() >= deadline) return finish(s, 'timeout');
    if (limits.maxTurns > 0 && s.turns - startTurns >= limits.maxTurns) return finish(s, 'max_turns');

    const manual = events.compactRequested?.() === true;
    const overWindow = contextTokens(s) > effectiveWindow(limits);
    if (manual || overWindow || shouldAutoCompact(s, limits, compactions, attemptedAt)) {
      const again = !manual && attemptedAt === s.conversation.messageCount;
      const r = again || (limits.autoCompact === false && !manual) ? 'none' : await compactNow(manual ? 'manual' : 'threshold');
      if (r === 'stop') return finish(s, signal?.aborted ? 'aborted' : 'timeout');
      // Over the hard window and unable to compact: sending would only overflow.
      if (r !== 'ok' && contextTokens(s) > effectiveWindow(limits)) {
        s.error ??= `context ${contextTokens(s)} tokens is over the ${effectiveWindow(limits)}-token window and could not be compacted`;
        return finish(s, 'budget_exceeded');
      }
      if (r === 'failed') delete s.error;
    }

    s.transcript.write('request', { turn: s.turns + 1, prefix: s.conversation.prefix.sha256, messages: s.conversation.messageCount });
    let turn: AssistantTurn;
    events.onRequest?.(s.turns + 1);
    try {
      turn = await s.conversation.send(combined, events.onDelta);
    } catch (err) {
      if (err instanceof PrefixBrokenError) throw err;
      if (signal?.aborted) return finish(s, 'aborted');
      if (wall.aborted) return finish(s, 'timeout');
      const msg = err instanceof Error ? err.message : String(err);
      // Pi: on a context overflow, compact once and retry the request.
      if (limits.autoCompact !== false && !overflowRetried && OVERFLOW_RE.test(msg)) {
        overflowRetried = true;
        const r = await compactNow('overflow', Math.min(keepRecentBudget(limits), Math.floor(effectiveWindow(limits) * 0.15)));
        if (r === 'stop') return finish(s, signal?.aborted ? 'aborted' : 'timeout');
        if (r === 'ok') continue;
      }
      s.error = s.error === undefined ? msg : `${msg}; ${s.error}`;
      s.transcript.write('error', { error: s.error });
      return finish(s, 'model_error');
    }
    s.turns++;
    overflowRetried = false;
    events.onTurn?.(turn);
    if (turn.usage) {
      s.totals.prompt += turn.usage.promptTokens;
      s.totals.cached += turn.usage.cachedTokens ?? 0;
      s.totals.completion += turn.usage.completionTokens;
      s.totals.lastContext = turn.usage.promptTokens + turn.usage.completionTokens;
      s.usageAt = s.conversation.messageCount + 1;
    }
    s.transcript.write('response', {
      turn: s.turns,
      content: turn.content,
      reasoningChars: turn.reasoning.length,
      toolCalls: turn.toolCalls,
      finishReason: turn.finishReason,
      usage: turn.usage,
      firstByteMs: turn.firstByteMs,
      totalMs: turn.totalMs,
      requestBytes: turn.requestBytes,
    });
    if (turn.content) events.onText?.(turn.content);

    let calls = turn.toolCalls;
    let textFallback = false;
    if (calls.length === 0 && turn.content) {
      const found = extractTextToolCalls(turn.content, s.turns);
      if (found.length > 0) {
        calls = found;
        textFallback = true;
      }
    }

    // Cut off mid-call: drop the partial call, ask for smaller pieces.
    if (turn.finishReason === 'length' && turn.toolCalls.length > 0) {
      s.conversation.addAssistant(turn.content, []);
      s.conversation.addUser(NOTE_CUT_OFF);
      events.onNote?.(NOTE_CUT_OFF);
      continue;
    }

    if (calls.length === 0) {
      if (turn.content.trim() === '') {
        s.conversation.addAssistant('', []);
        if (s.emptyNudged) {
          s.error = 'model returned two empty turns';
          return finish(s, 'model_error');
        }
        s.emptyNudged = true;
        s.conversation.addUser(NOTE_EMPTY);
        events.onNote?.(NOTE_EMPTY);
        continue;
      }
      s.conversation.addAssistant(turn.content, []);
      s.finalText = turn.content;
      return finish(s, 'final');
    }

    s.conversation.addAssistant(turn.content, textFallback ? [] : calls);
    let progress = false;
    let stuck = false;
    let stuckWhy = '';
    const textResults: string[] = [];
    for (let i = 0; i < calls.length; i++) {
      const call = calls[i]!;
      const label = `t${s.turns}-c${i + 1}`;
      let result: ToolResult;
      let parsedArgs: Record<string, unknown> | null = null;
      events.onToolStart?.(call, i);
      if (i >= MAX_CALLS_PER_TURN) {
        result = { text: `at most ${MAX_CALLS_PER_TURN} tool calls per turn; call the rest next turn`, isError: true };
      } else {
        // Each call gets its own signal so the user can skip just this call (skipCall) without stopping the turn.
        const callCtl = new AbortController();
        const relay = (): void => { callCtl.abort(combined.reason); };
        if (combined.aborted) callCtl.abort(combined.reason);
        else combined.addEventListener('abort', relay, { once: true });
        const current = { id: call.id, controller: callCtl, skipped: false };
        s.current = current;
        let r: Awaited<ReturnType<typeof executeCall>>;
        try {
          r = await executeCall(s, call, label, callCtl.signal, limits, events.onToolOutput ? (text) => events.onToolOutput?.(call, text) : undefined);
        } finally {
          combined.removeEventListener('abort', relay);
          if (s.current === current) s.current = undefined;
        }
        if (current.skipped && !combined.aborted) {
          const partial = r.result.text.replace(/\n?aborted$/u, '').trimEnd();
          r = { args: r.args, result: { text: `${partial === '' ? '' : `${partial}\n`}${SKIPPED_TEXT}`, isError: true } };
        }
        result = r.result;
        parsedArgs = r.args;
        if (parsedArgs) {
          const key = callKey(call.name, parsedArgs);
          const verdict = s.repeat.record(key);
          if (verdict === 'warn') result = { ...result, text: `${result.text}\n${REPEAT_WARNING}` };
          if (verdict === 'fail') {
            stuck = true;
            stuckWhy = 'the same tool call was repeated 5 times';
          }
          if (!result.isError && (call.name === 'write' || call.name === 'edit')) {
            progress = true;
            s.nearRepeat.reset();
          }
          // Reading something new, planning, asking or delegating is progress too.
          if (!result.isError && call.name !== 'shell' && call.name !== 'write' && call.name !== 'edit' && s.progress.noteCall(key)) progress = true;
          if (call.name === 'shell' && typeof parsedArgs['command'] === 'string') {
            if (s.progress.noteShell(parsedArgs['command'])) progress = true;
            const near = s.nearRepeat.record(parsedArgs['command'], result.text);
            if (near !== 'ok') {
              if ('fail' in near) {
                stuck = true;
                stuckWhy = near.fail === 'near_repeat'
                  ? 'the same command kept being rerun in different forms'
                  : 'shell commands kept returning the same output';
              } else if (verdict !== 'warn') {
                result = { ...result, text: `${result.text}\n${near.warn}` };
              }
            }
          }
        }
      }
      const text = globalCap(result.isError ? `error: ${result.text}` : result.text);
      events.onToolCall?.(call.name, parsedArgs, result, call, i, text);
      s.transcript.write('tool', {
        turn: s.turns,
        name: call.name,
        id: call.id,
        arguments: call.arguments,
        isError: result.isError,
        resultChars: text.length,
        spillFile: result.spillFile ?? null,
      });
      if (textFallback) textResults.push(`Result of ${call.name}:\n${text}`);
      else s.conversation.addToolResult(call.id, text);
    }
    if (textFallback) {
      s.conversation.addUser(textResults.join('\n\n'));
      events.onNote?.(textResults.join('\n\n'));
    }
    if (stuck) {
      s.error = stuckWhy;
      return finish(s, 'stuck');
    }
    if (s.progress.endTurn(progress)) {
      s.error = 'no new file change, read or command for 8 turns';
      return finish(s, 'stuck');
    }
  }
  return s;
}

/** Tokens the system prompt and tools take (estimated once per conversation). */
function headTokens(s: Session): number {
  return estimateTokens(s.conversation.prefix.systemMessageJson) + estimateTokens(s.conversation.prefix.toolsJson);
}

/**
 * Current context size, Pi's way: the last response's usage plus an estimate of
 * the messages added since; a full estimate when no usage is known (resume,
 * right after compaction).
 */
export function contextTokens(s: Session): number {
  const snapshot = s.conversation.snapshot();
  if (s.totals.lastContext > 0 && s.usageAt > 0 && s.usageAt <= snapshot.length) {
    return s.totals.lastContext + estimateAll(snapshot.slice(s.usageAt));
  }
  return headTokens(s) + estimateAll(snapshot);
}

/** The window compaction works against: the token budget, capped by the model's window. */
export function effectiveWindow(limits: Limits): number {
  return limits.contextWindow !== undefined && limits.contextWindow > 0
    ? Math.min(limits.tokenBudget, limits.contextWindow)
    : limits.tokenBudget;
}

/** Pi's reserveTokens (16,384), at most a quarter of a small window. */
export function reserveBudget(limits: Limits): number {
  const win = effectiveWindow(limits);
  return Math.min(Math.floor(win / 4), Math.max(1024, limits.reserveTokens ?? DEFAULT_RESERVE_TOKENS));
}

/** Pi's keepRecentTokens (20,000), at most 30% of a small window. */
export function keepRecentBudget(limits: Limits): number {
  const win = effectiveWindow(limits);
  return Math.min(Math.floor(win * 0.3), Math.max(0, limits.keepRecentTokens ?? DEFAULT_KEEP_RECENT_TOKENS));
}

/** Context size at which automatic compaction runs. */
/**
 * Skip the tool call running now: it is cancelled and the model is told the user skipped it; the turn goes on.
 * @param callId - only skip when this call is the running one (omit to skip whatever runs).
 * @returns whether a call was skipped.
 */
export function skipCall(s: Session, callId?: string): boolean {
  const current = s.current;
  if (current === undefined || (callId !== undefined && current.id !== callId) || current.skipped) return false;
  current.skipped = true;
  current.controller.abort(new Error('skipped by the user'));
  return true;
}

export function compactThreshold(limits: Limits): number {
  return effectiveWindow(limits) - reserveBudget(limits);
}

function shouldAutoCompact(s: Session, limits: Limits, compactions: number, attemptedAt: number): boolean {
  if (limits.autoCompact === false) return false;
  if (compactions >= MAX_COMPACTIONS_PER_RUN) return false;
  if (s.conversation.messageCount < MIN_COMPACT_MESSAGES) return false;
  if (attemptedAt === s.conversation.messageCount) return false;
  return contextTokens(s) > compactThreshold(limits);
}

/**
 * Compact a session's history (Pi's design, see compaction.ts). Also used by
 * `/compact` and the context ring's Compact action.
 * @returns what changed, or null when there was nothing older to summarize.
 * @throws CompactionError when the summary could not be made (history unchanged).
 */
export async function compactSession(
  s: Session,
  signal: AbortSignal,
  events: LoopEvents = {},
  focus?: string,
  keepRecentTokens = DEFAULT_KEEP_RECENT_TOKENS,
  reason: CompactInfo['reason'] = 'manual',
  window = 0,
): Promise<CompactInfo | null> {
  const beforeMessages = s.conversation.messageCount;
  if (beforeMessages === 0) return null;
  const beforeTokens = contextTokens(s);
  const maxPromptTokens = Math.max(8_000, (window > 0 ? window : 100_000) - s.config.max_tokens - 2_000);
  const out = await compactHistory({
    snapshot: s.conversation.snapshot(),
    keepRecentTokens,
    maxPromptTokens,
    config: s.config,
    signal,
    ...(s.fetchImpl ? { fetchImpl: s.fetchImpl } : {}),
    ...(s.connection ? { connection: s.connection } : {}),
    ...(focus !== undefined ? { focus } : {}),
    todos: s.todos,
  });
  if (out === null) return null;
  if (out.usage) {
    s.totals.prompt += out.usage.promptTokens;
    s.totals.completion += out.usage.completionTokens;
  }
  s.conversation.compact(out.messages);
  s.totals.lastContext = 0;
  s.usageAt = 0;
  // The guards start over on the compacted history.
  s.repeat = new RepeatGuard();
  s.nearRepeat = new NearRepeatGuard();
  s.progress = new ProgressGuard();
  const afterTokens = contextTokens(s);
  const info: CompactInfo = { reason, beforeMessages, beforeTokens, afterTokens, summarized: out.summarized, kept: out.kept, summary: out.summary };
  s.transcript.write('compact', {
    turn: s.turns,
    reason,
    beforeMessages,
    summarized: out.summarized,
    keptTailMessages: out.kept,
    beforeTokens,
    afterTokens,
    summaryChars: out.summary.length,
  });
  events.onNote?.(`Compacted context (${reason}): ${out.summarized} older messages summarized, ${out.kept} kept; ~${beforeTokens} → ~${afterTokens} tokens.`);
  events.onCompact?.(info);
  return info;
}

function finish(s: Session, result: LoopResult): Session {
  s.result = result;
  s.transcript.write('end', { result, turns: s.turns, totals: s.totals, error: s.error ?? null });
  return s;
}

async function executeCall(
  s: Session,
  call: RawToolCall,
  label: string,
  signal: AbortSignal,
  limits: Limits,
  onOutput?: (text: string) => void,
): Promise<{ result: ToolResult; args: Record<string, unknown> | null }> {
  if (!(TOOL_NAMES as readonly string[]).includes(call.name)) {
    return { result: { text: `unknown tool "${call.name}"; valid tools: ${TOOL_NAMES.join(', ')}`, isError: true }, args: null };
  }
  const name = call.name as ToolName;
  if (s.mode === 'plan' && (name === 'write' || name === 'edit')) {
    return { result: { text: 'Plan mode is read-only; produce a structured plan instead of editing files.', isError: true }, args: null };
  }
  if (s.mode === 'ask' && (name === 'write' || name === 'edit' || name === 'shell')) {
    return { result: { text: 'Ask mode is read-only; answer the question using read, grep, glob, list, and fetch.', isError: true }, args: null };
  }
  const parsed = parseArguments(call.arguments);
  if (!parsed.ok) {
    return { result: { text: `${parsed.error}. Expected ${TOOL_SIGNATURES[name]} as a JSON object.`, isError: true }, args: null };
  }
  if (parsed.repaired) s.transcript.write('repair', { turn: s.turns, name, original: call.arguments });
  const runSubagent = s.subagents
    ? async (task: string, readonly: boolean): Promise<string> => {
        const childMode: ChatMode = readonly || s.mode !== 'agent' ? 'plan' : 'agent';
        const child = createSession({
          config: s.config,
          workdir: s.workdir,
          runDir: s.runDir,
          transcriptFile: path.join(s.runDir, `subagent-${label}.jsonl`),
          prefix: s.conversation.prefix,
          mode: childMode,
          subagents: false,
          ...(s.fetchImpl ? { fetchImpl: s.fetchImpl } : {}),
          ...(s.connection ? { connection: s.connection } : {}),
        });
        const prompt = childMode === 'plan'
          ? `[Sub-agent: read-only research]\n${task}\nReturn a concise, factual summary with exact file paths and line numbers.`
          : `[Sub-agent]\n${task}\nComplete this focused task and return a concise summary of what you found or changed.`;
        const say = (line: string): void => { onOutput?.(`${line}\n`); };
        say(`sub-agent started (${childMode === 'plan' ? 'read-only' : 'can edit'})`);
        await runTurns(child, prompt, {
          maxTurns: SUBAGENT_MAX_TURNS,
          tokenBudget: effectiveWindow(limits),
          wallClockS: Math.min(SUBAGENT_WALL_CLOCK_S, limits.wallClockS),
          ...(limits.autoCompact === undefined ? {} : { autoCompact: limits.autoCompact }),
        }, signal, {
          onRequest: (n) => { say(`· step ${n}`); },
          onToolStart: (c) => { say(`  ${c.name} ${shortArgs(c.arguments)}`); },
          onCompact: (info) => { say(`  compacted ~${info.beforeTokens} → ~${info.afterTokens} tokens`); },
        });
        say(`sub-agent ended: ${child.result ?? 'unknown'} after ${child.turns} steps`);
        if (child.finalText.trim() !== '') return child.finalText.trim();
        return `Sub-agent ended (${child.result ?? 'unknown'}${child.error ? `: ${child.error}` : ''}) after ${child.turns} steps without a final answer.`;
      }
    : undefined;
  const ctx: ToolContext = {
    workdir: s.workdir,
    runDir: s.runDir,
    config: s.config,
    signal,
    readFiles: s.readFiles,
    todos: s.todos,
    callLabel: label,
    ...onOutput ? { onOutput } : {},
    ...runSubagent ? { runSubagent } : {},
    ...s.askUser ? { askUser: s.askUser } : {},
    ...s.startSession ? { startSession: s.startSession } : {},
  };
  try {
    return { result: await TOOLS[name].run(parsed.value, ctx), args: parsed.value };
  } catch (err) {
    if (err instanceof ToolArgError) {
      return { result: { text: `${err.message}. Expected ${TOOL_SIGNATURES[name]}.`, isError: true }, args: parsed.value };
    }
    if (err instanceof PathError) return { result: { text: err.message, isError: true }, args: parsed.value };
    return { result: { text: `${name} failed: ${err instanceof Error ? err.message : String(err)}`, isError: true }, args: parsed.value };
  }
}

/** One-line view of tool arguments for progress lines. */
function shortArgs(raw: string): string {
  const flat = raw.replace(/\s+/gu, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 117)}...` : flat;
}

export { ModelError };
