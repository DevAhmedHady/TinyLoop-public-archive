/**
 * One conversation under limits (plan §3.2, §5.3; TaskPlans/M1.md T1.6 and
 * M4.md T4.1, T4.2). Harness notes are always user-role messages.
 */
import type { Config } from './config.js';
import { callKey, NearRepeatGuard, ProgressGuard, REPEAT_WARNING, RepeatGuard } from './guards.js';
import { prefixFor, TOOL_NAMES, type Prefix, type ToolName } from './prefix.js';
import { Conversation, ModelError, PrefixBrokenError, type AssistantTurn, type ConversationOptions, type FetchLike, type StreamDelta } from './provider/chat.js';
import { extractTextToolCalls, parseArguments, type RawToolCall } from './provider/toolcalls.js';
import { globalCap } from './tools/cap.js';
import { TOOL_SIGNATURES, TOOLS } from './tools/index.js';
import { PathError } from './tools/paths.js';
import { ToolArgError, type ToolContext, type ToolResult } from './tools/types.js';
import { Transcript } from './transcript.js';

export const MAX_CALLS_PER_TURN = 4;
/** Trigger auto-compaction when context reaches this fraction of `limits.tokenBudget`. */
export const AUTO_COMPACT_RATIO = 0.8;
/** Minimum stored messages before auto-compaction will run (avoids compacting a single turn). */
export const MIN_COMPACT_MESSAGES = 6;
/** Maximum automatic compactions allowed in a single `runTurns` call. */
export const MAX_COMPACTIONS_PER_RUN = 5;
/** Conservative chars-per-token divisor for pre-send context estimation. */
const ESTIMATE_CHARS_PER_TOKEN = 3.5;

export type LoopResult = 'final' | 'max_turns' | 'budget_exceeded' | 'timeout' | 'model_error' | 'stuck' | 'aborted';

export interface Limits {
  maxTurns: number;
  tokenBudget: number;
  wallClockS: number;
}

export interface Totals {
  prompt: number;
  cached: number;
  completion: number;
  /** prompt + completion of the latest request: the conversation's size. */
  lastContext: number;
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
  /** A tool call finished; `text` is what the model sees (capped, `error: ` prefixed on failure). */
  /** Live output of a running shell call (display only; not sent to the model). */
  onToolOutput?(call: RawToolCall, text: string): void;
  onToolCall?(name: string, args: Record<string, unknown> | null, result: ToolResult, call: RawToolCall, index: number, text: string): void;
  onTurn?(turn: AssistantTurn): void;
}

export interface Session {
  conversation: Conversation;
  config: Config;
  workdir: string;
  runDir: string;
  transcript: Transcript;
  readFiles: Set<string>;
  turns: number;
  totals: Totals;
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
}

export const NOTE_CUT_OFF =
  'Your tool call was cut off. Repeat it in smaller pieces; for a large write, write part of the file and add the rest with edit.';
export const NOTE_EMPTY = 'Continue with the task, or give your final summary.';
export const NOTE_COMPACT_PROMPT =
  'Context limit is approaching. Write a concise, factual handoff summary of the conversation so far so work can continue seamlessly.\n'
  + 'Include:\n'
  + '- The user\'s original goal and key requirements\n'
  + '- Files read, modified, or created (exact paths)\n'
  + '- Important findings, decisions, and commands run\n'
  + '- Current status and the exact next steps remaining\n'
  + 'Do not call any tools; reply with the summary text only.';

export function createSession(opts: StartOptions): Session {
  return {
    conversation: newConversation(opts),
    config: opts.config,
    workdir: opts.workdir,
    runDir: opts.runDir,
    transcript: new Transcript(opts.transcriptFile),
    readFiles: new Set(),
    turns: 0,
    totals: { prompt: 0, cached: 0, completion: 0, lastContext: 0 },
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
  const deadline = Date.now() + limits.wallClockS * 1000;
  const startTurns = s.turns;
  const wall = AbortSignal.timeout(Math.max(1, limits.wallClockS * 1000));
  const combined = signal ? AbortSignal.any([signal, wall]) : wall;
  let compactions = 0;
  let lastCompactTurn = -2;

  while (s.result === null) {
    if (signal?.aborted) return finish(s, 'aborted');
    if (Date.now() >= deadline) return finish(s, 'timeout');
    if (s.turns - startTurns >= limits.maxTurns) return finish(s, 'max_turns');

    if (shouldAutoCompact(s, limits, compactions, lastCompactTurn)) {
      const ok = await compactConversation(s, combined, events);
      if (signal?.aborted) return finish(s, 'aborted');
      if (wall.aborted) return finish(s, 'timeout');
      if (ok) {
        compactions++;
        lastCompactTurn = s.turns;
      }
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
      s.error = err instanceof Error ? err.message : String(err);
      s.transcript.write('error', { error: s.error });
      return finish(s, 'model_error');
    }
    s.turns++;
    events.onTurn?.(turn);
    if (turn.usage) {
      s.totals.prompt += turn.usage.promptTokens;
      s.totals.cached += turn.usage.cachedTokens ?? 0;
      s.totals.completion += turn.usage.completionTokens;
      s.totals.lastContext = turn.usage.promptTokens + turn.usage.completionTokens;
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
      if (overBudget(s, limits)) return finish(s, 'budget_exceeded');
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
        const r = await executeCall(s, call, label, combined, events.onToolOutput ? (text) => events.onToolOutput?.(call, text) : undefined);
        result = r.result;
        parsedArgs = r.args;
        if (parsedArgs) {
          const verdict = s.repeat.record(callKey(call.name, parsedArgs));
          if (verdict === 'warn') result = { ...result, text: `${result.text}\n${REPEAT_WARNING}` };
          if (verdict === 'fail') {
            stuck = true;
            stuckWhy = 'the same tool call was repeated 5 times';
          }
          if (!result.isError && (call.name === 'write' || call.name === 'edit')) {
            progress = true;
            s.nearRepeat.reset();
          }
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
      s.error = 'no file change and no new command for 8 turns';
      return finish(s, 'stuck');
    }
    if (overBudget(s, limits)) {
      if (shouldAutoCompact(s, limits, compactions, lastCompactTurn)) {
        const ok = await compactConversation(s, combined, events);
        if (signal?.aborted) return finish(s, 'aborted');
        if (wall.aborted) return finish(s, 'timeout');
        if (ok) {
          compactions++;
          lastCompactTurn = s.turns;
          continue;
        }
      }
      return finish(s, 'budget_exceeded');
    }
  }
  return s;
}

function estimatedTokens(s: Session): number {
  return Math.ceil(Buffer.byteLength(s.conversation.body()) / ESTIMATE_CHARS_PER_TOKEN);
}

function shouldAutoCompact(s: Session, limits: Limits, compactions: number, lastCompactTurn: number): boolean {
  if (compactions >= MAX_COMPACTIONS_PER_RUN) return false;
  if (s.turns - lastCompactTurn < 2) return false;
  if (s.conversation.messageCount < MIN_COMPACT_MESSAGES) return false;
  const threshold = Math.floor(limits.tokenBudget * AUTO_COMPACT_RATIO);
  return Math.max(s.totals.lastContext, estimatedTokens(s)) >= threshold;
}

function fallbackSummary(snapshot: readonly string[]): string {
  const lines: string[] = [];
  for (const raw of snapshot) {
    try {
      const msg = JSON.parse(raw) as { role?: string; content?: unknown; tool_calls?: { function?: { name?: string } }[] };
      if (msg.role === 'user' && typeof msg.content === 'string') {
        const trimmed = msg.content.trim().slice(0, 400);
        if (trimmed !== '') lines.push(`User: ${trimmed}`);
      } else if (msg.role === 'assistant') {
        const text = typeof msg.content === 'string' ? msg.content.trim().slice(0, 300) : '';
        const tools = Array.isArray(msg.tool_calls)
          ? msg.tool_calls.map((c) => c.function?.name).filter((n): n is string => typeof n === 'string')
          : [];
        if (text !== '') lines.push(`Assistant: ${text}`);
        if (tools.length > 0) lines.push(`Assistant called: ${tools.join(', ')}`);
      }
    } catch {
      // Skip malformed entry in fallback summary.
    }
  }
  return lines.slice(-12).join('\n') || 'Continue with the current task.';
}

async function compactConversation(s: Session, signal: AbortSignal, events: LoopEvents): Promise<boolean> {
  const beforeMessages = s.conversation.messageCount;
  const beforeTokens = Math.max(s.totals.lastContext, estimatedTokens(s));
  const snapshot = s.conversation.snapshot();
  let summary = '';
  s.conversation.addUser(NOTE_COMPACT_PROMPT);
  try {
    const turn = await s.conversation.send(signal);
    if (turn.usage) {
      s.totals.prompt += turn.usage.promptTokens;
      s.totals.cached += turn.usage.cachedTokens ?? 0;
      s.totals.completion += turn.usage.completionTokens;
    }
    summary = turn.content.trim();
  } catch {
    if (signal.aborted) return false;
    summary = '';
  }
  if (summary === '') summary = fallbackSummary(snapshot);
  const handoff = `[Auto-compacted conversation summary]\n\n${summary}\n\nContinue with the task from where we left off.`;
  s.conversation.compact([JSON.stringify({ role: 'user', content: handoff })]);
  s.totals.lastContext = estimatedTokens(s);
  s.transcript.write('compact', {
    turn: s.turns,
    beforeMessages,
    beforeTokens,
    afterTokens: s.totals.lastContext,
    summaryChars: summary.length,
  });
  events.onNote?.(`Auto-compacted conversation (${beforeMessages} messages, ~${beforeTokens} tokens → ~${s.totals.lastContext} tokens).`);
  return true;
}

function overBudget(s: Session, limits: Limits): boolean {
  return s.totals.lastContext > limits.tokenBudget;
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
  onOutput?: (text: string) => void,
): Promise<{ result: ToolResult; args: Record<string, unknown> | null }> {
  if (!(TOOL_NAMES as readonly string[]).includes(call.name)) {
    return { result: { text: `unknown tool "${call.name}"; valid tools: ${TOOL_NAMES.join(', ')}`, isError: true }, args: null };
  }
  const name = call.name as ToolName;
  const parsed = parseArguments(call.arguments);
  if (!parsed.ok) {
    return { result: { text: `${parsed.error}. Expected ${TOOL_SIGNATURES[name]} as a JSON object.`, isError: true }, args: null };
  }
  if (parsed.repaired) s.transcript.write('repair', { turn: s.turns, name, original: call.arguments });
  const ctx: ToolContext = {
    workdir: s.workdir,
    runDir: s.runDir,
    config: s.config,
    signal,
    readFiles: s.readFiles,
    callLabel: label,
    ...onOutput ? { onOutput } : {},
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

export { ModelError };
