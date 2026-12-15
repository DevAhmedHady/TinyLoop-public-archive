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
import { ToolArgError, type AskUserAnswer, type AskUserQuestion, type TodoItem, type ToolContext, type ToolResult } from './tools/types.js';
import { Transcript } from './transcript.js';

export const MAX_CALLS_PER_TURN = 4;
/** Trigger auto-compaction when context reaches this fraction of `limits.tokenBudget` (fallback when reserveTokens unset). */
export const AUTO_COMPACT_RATIO = 0.8;
/** Minimum stored messages before auto-compaction will run (avoids compacting a single turn). */
export const MIN_COMPACT_MESSAGES = 6;
/** Maximum automatic compactions allowed in a single `runTurns` call. */
export const MAX_COMPACTIONS_PER_RUN = 20;
/** Conservative chars-per-token divisor for pre-send context estimation. */
const ESTIMATE_CHARS_PER_TOKEN = 3.5;
/** Pattern matching server errors caused by exceeding the model's context window. */
const OVERFLOW_RE = /context.{0,24}(length|window|size|limit|exceed)|too many tokens|maximum context|n_ctx|kv.?cache/i;

export type LoopResult = 'final' | 'max_turns' | 'budget_exceeded' | 'timeout' | 'model_error' | 'stuck' | 'aborted';
/** Copilot-style chat mode: `agent` (full tools), `plan` (read-only planning), `ask` (read-only Q&A). */
export type ChatMode = 'agent' | 'plan' | 'ask';

export interface Limits {
  maxTurns: number;
  tokenBudget: number;
  wallClockS: number;
  /** Automatically compact history using Pi-style reserveTokens / keepRecentTokens; defaults to `true`. */
  autoCompact?: boolean;
  /** Active model's context window in tokens (from server or config); defaults to `tokenBudget`. */
  contextWindow?: number;
  /** Safety buffer left at the top of `contextWindow` before compacting (Pi `reserveTokens`). */
  reserveTokens?: number;
  /** Token budget of recent messages kept verbatim after compaction (Pi `keepRecentTokens`). */
  keepRecentTokens?: number;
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
  todos: TodoItem[];
  mode: ChatMode;
  subagents: boolean;
  askUser?: (questions: readonly AskUserQuestion[], signal: AbortSignal) => Promise<AskUserAnswer[]>;
  fetchImpl?: FetchLike;
  connection?: ConversationOptions;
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
  /** Chat mode (`agent`, `plan`, or `ask`); defaults to `agent`. */
  mode?: ChatMode;
  /** Allow the `subagent` tool to spawn isolated child sessions; defaults to `false`. */
  subagents?: boolean;
  /** Interactive question handler powering `ask_user`. */
  askUser?: (questions: readonly AskUserQuestion[], signal: AbortSignal) => Promise<AskUserAnswer[]>;
}

export const NOTE_CUT_OFF =
  'Your tool call was cut off. Repeat it in smaller pieces; for a large write, write part of the file and add the rest with edit.';
export const NOTE_EMPTY = 'Continue with the task, or give your final summary.';
export const NOTE_COMPACT_PROMPT =
  'Summarize the older conversation history into a concise, structured handoff so work continues seamlessly without re-reading files.\n'
  + 'Use these exact sections:\n'
  + '## Goal\n'
  + '## Progress (Done & In Progress)\n'
  + '## Key Decisions & Findings\n'
  + '## Files Read or Modified (exact paths)\n'
  + '## Next Steps\n'
  + 'If a previous summary is present, merge its still-relevant facts into this updated summary. Do not call any tools; reply with the summary only.';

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
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.connection ? { connection: opts.connection } : {}),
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
  let effectiveMaxTurns = limits.maxTurns;

  while (s.result === null) {
    if (signal?.aborted) return finish(s, 'aborted');
    if (Date.now() >= deadline) return finish(s, 'timeout');
    if (s.turns - startTurns >= effectiveMaxTurns) return finish(s, 'max_turns');

    if (shouldAutoCompact(s, limits, compactions, lastCompactTurn)) {
      const ok = await compactConversation(s, limits, combined, events);
      if (signal?.aborted) return finish(s, 'aborted');
      if (wall.aborted) return finish(s, 'timeout');
      if (ok) {
        compactions++;
        lastCompactTurn = s.turns;
        effectiveMaxTurns = Math.min(limits.maxTurns * 2, effectiveMaxTurns + 10);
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
      const msg = err instanceof Error ? err.message : String(err);
      if (limits.autoCompact !== false && compactions < MAX_COMPACTIONS_PER_RUN && s.conversation.messageCount >= 2 && OVERFLOW_RE.test(msg)) {
        const recovered = await compactConversation(s, { ...limits, keepRecentTokens: 0 }, combined, events);
        if (signal?.aborted) return finish(s, 'aborted');
        if (wall.aborted) return finish(s, 'timeout');
        if (recovered) {
          compactions++;
          lastCompactTurn = s.turns;
          continue;
        }
      }
      s.error = msg;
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
        const ok = await compactConversation(s, limits, combined, events);
        if (signal?.aborted) return finish(s, 'aborted');
        if (wall.aborted) return finish(s, 'timeout');
        if (ok) {
          compactions++;
          lastCompactTurn = s.turns;
          effectiveMaxTurns = Math.min(limits.maxTurns * 2, effectiveMaxTurns + 10);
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

function effectiveWindow(limits: Limits): number {
  return limits.contextWindow !== undefined && limits.contextWindow > 0
    ? Math.min(limits.tokenBudget, limits.contextWindow)
    : limits.tokenBudget;
}

function reserveBudget(limits: Limits): number {
  const win = effectiveWindow(limits);
  if (limits.reserveTokens !== undefined) return Math.min(Math.floor(win * 0.5), Math.max(1024, limits.reserveTokens));
  return Math.min(16_384, Math.max(2_048, Math.floor(win * (1 - AUTO_COMPACT_RATIO))));
}

function keepRecentBudget(limits: Limits): number {
  const win = effectiveWindow(limits);
  if (limits.keepRecentTokens !== undefined) return Math.max(0, limits.keepRecentTokens);
  return Math.min(20_000, Math.max(2_048, Math.floor(win * 0.3)));
}

function shouldAutoCompact(s: Session, limits: Limits, compactions: number, lastCompactTurn: number): boolean {
  if (limits.autoCompact === false) return false;
  if (compactions >= MAX_COMPACTIONS_PER_RUN) return false;
  if (s.turns - lastCompactTurn < 2) return false;
  if (s.conversation.messageCount < MIN_COMPACT_MESSAGES) return false;
  const threshold = effectiveWindow(limits) - reserveBudget(limits);
  return Math.max(s.totals.lastContext, estimatedTokens(s)) > threshold;
}

function msgRole(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : '';
  } catch {
    return '';
  }
}

/**
 * Pi-style cut point: walk backward from the newest message, keeping atomic turn
 * groups (`user` or `assistant` + its `tool` results) within `keepRecentTokens`.
 * Returns the index where the verbatim tail starts (0 means nothing older to cut).
 */
export function findCompactCutPoint(snapshot: readonly string[], keepRecentTokens: number): number {
  if (keepRecentTokens <= 0 || snapshot.length <= 2) return snapshot.length;
  // Group messages into atomic units so a `tool` result is never orphaned from its `assistant` call.
  const groupStarts: number[] = [];
  for (let i = 0; i < snapshot.length; i++) {
    if (msgRole(snapshot[i]!) !== 'tool') groupStarts.push(i);
  }
  if (groupStarts.length <= 1) return snapshot.length;
  let keptTokens = 0;
  let cutIndex = snapshot.length;
  const minCutGroup = Math.max(1, Math.floor(groupStarts.length / 2));
  for (let g = groupStarts.length - 1; g >= minCutGroup; g--) {
    const start = groupStarts[g]!;
    const end = g + 1 < groupStarts.length ? groupStarts[g + 1]! : snapshot.length;
    let groupBytes = 0;
    for (let i = start; i < end; i++) groupBytes += Buffer.byteLength(snapshot[i]!);
    const groupTokens = Math.ceil(groupBytes / ESTIMATE_CHARS_PER_TOKEN);
    if (keptTokens + groupTokens > keepRecentTokens && cutIndex < snapshot.length) break;
    keptTokens += groupTokens;
    cutIndex = start;
  }
  return cutIndex;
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

/** Compact a session's conversation history using Pi-style keepRecentTokens + structured handoff summary. */
export async function compactSession(
  s: Session,
  signal: AbortSignal,
  events: LoopEvents = {},
  focus?: string,
  keepRecentTokens = 0,
): Promise<{ beforeMessages: number; beforeTokens: number; afterTokens: number; summary: string } | null> {
  const beforeMessages = s.conversation.messageCount;
  if (beforeMessages === 0) return null;
  const beforeTokens = Math.max(s.totals.lastContext, estimatedTokens(s));
  const snapshot = s.conversation.snapshot();
  const cut = findCompactCutPoint(snapshot, keepRecentTokens);
  const older = cut > 0 ? snapshot.slice(0, cut) : snapshot;
  const tail = cut > 0 && cut < snapshot.length ? snapshot.slice(cut) : [];

  let summary = '';
  const todoBlock = s.todos.length > 0
    ? `\nCurrent task checklist:\n${s.todos.map((t) => `- [${t.status}] ${t.title}`).join('\n')}`
    : '';
  const prompt = focus && focus.trim() !== ''
    ? `${NOTE_COMPACT_PROMPT}${todoBlock}\nFocus especially on: ${focus.trim()}`
    : `${NOTE_COMPACT_PROMPT}${todoBlock}`;
  s.conversation.addUser(prompt);
  try {
    const turn = await s.conversation.send(signal);
    if (turn.usage) {
      s.totals.prompt += turn.usage.promptTokens;
      s.totals.cached += turn.usage.cachedTokens ?? 0;
      s.totals.completion += turn.usage.completionTokens;
    }
    summary = turn.content.trim();
  } catch {
    if (signal.aborted) return null;
    summary = '';
  }
  if (summary === '') summary = fallbackSummary(older);
  const handoff = tail.length > 0
    ? `[Auto-compacted earlier history]\n\n${summary}\n\n[The most recent ${tail.length} message(s) follow verbatim.]`
    : `[Auto-compacted conversation summary]\n\n${summary}\n\nContinue with the task from where we left off.`;
  s.conversation.compact([JSON.stringify({ role: 'user', content: handoff }), ...tail]);
  s.totals.lastContext = estimatedTokens(s);
  s.transcript.write('compact', {
    turn: s.turns,
    beforeMessages,
    keptTailMessages: tail.length,
    beforeTokens,
    afterTokens: s.totals.lastContext,
    summaryChars: summary.length,
  });
  events.onNote?.(
    `Auto-compacted conversation (${beforeMessages} msgs, kept ${tail.length} recent; ~${beforeTokens} → ~${s.totals.lastContext} tokens).`,
  );
  return { beforeMessages, beforeTokens, afterTokens: s.totals.lastContext, summary };
}

async function compactConversation(s: Session, limits: Limits, signal: AbortSignal, events: LoopEvents): Promise<boolean> {
  return (await compactSession(s, signal, events, undefined, keepRecentBudget(limits))) !== null;
}

function overBudget(s: Session, limits: Limits): boolean {
  return s.totals.lastContext > effectiveWindow(limits);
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
          transcriptFile: null,
          prefix: s.conversation.prefix,
          mode: childMode,
          subagents: false,
          ...(s.fetchImpl ? { fetchImpl: s.fetchImpl } : {}),
          ...(s.connection ? { connection: s.connection } : {}),
        });
        const prompt = childMode === 'plan'
          ? `[Sub-agent: read-only research]\n${task}\nReturn a concise, factual summary with exact file paths and line numbers.`
          : `[Sub-agent]\n${task}\nComplete this focused task and return a concise summary of what you found or changed.`;
        await runTurns(child, prompt, { maxTurns: 15, tokenBudget: 40_000, wallClockS: 180 }, signal);
        if (child.finalText.trim() !== '') return child.finalText.trim();
        return `Sub-agent ended (${child.result ?? 'unknown'}${child.error ? `: ${child.error}` : ''}).`;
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
