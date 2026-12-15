/**
 * Context compaction, following pi-coding-agent's design (core/compaction):
 *
 * - Trigger: context tokens > window - reserveTokens (Pi default 16,384).
 * - Cut point: walk back from the newest message until keepRecentTokens
 *   (Pi default 20,000) are kept; cut only at a user or assistant message, so a
 *   tool result never loses its call. A cut at an assistant message splits a
 *   turn; its user request goes into the summary.
 * - Summary: a separate request with a summarizer system prompt, no tools and
 *   thinking off. The older messages are serialized as text (tool results cut
 *   to 2,000 characters) so the model cannot continue them. A previous summary
 *   is updated, not discarded. Read and modified files are listed after it.
 * - The summary goes back as one user message with Pi's wording; the recent
 *   messages follow verbatim. A failed, cut-off or empty summary is an error and
 *   never replaces history.
 *
 * TinyLoop differences: one summary request (Pi makes a second one for the
 * split turn's prefix; here the prompt asks for the in-progress request in the
 * same summary), and the session checklist is appended to the summary message.
 */
import type { Config } from './config.js';
import { completeStandalone, type ConversationOptions, type FetchLike } from './provider/chat.js';
import type { TodoItem } from './tools/types.js';

export const DEFAULT_RESERVE_TOKENS = 16_384;
export const DEFAULT_KEEP_RECENT_TOKENS = 20_000;
const TOOL_RESULT_MAX_CHARS = 2000;
const TOOL_ARGS_MAX_CHARS = 600;

export const SUMMARY_PREFIX = 'The conversation history before this point was compacted into the following summary:\n\n<summary>\n';
export const SUMMARY_SUFFIX = '\n</summary>';
/** Handoff prefix written by TinyLoop before the Pi-style rewrite; still read as a previous summary. */
const LEGACY_PREFIX = '[Auto-compacted';

export const SUMMARIZATION_SYSTEM_PROMPT = 'You are a context summarization assistant. Your task is to read a conversation between a user and an AI coding assistant, then produce a structured summary following the exact format specified.\n\nDo NOT continue the conversation. Do NOT respond to any questions in the conversation. Do NOT call tools. ONLY output the structured summary.';

const FORMAT = `## Goal
[What is the user trying to accomplish? Quote the latest user request in full if it is still being worked on.]

## Constraints & Preferences
- [Constraints, preferences or requirements the user stated, or "(none)"]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Data, examples, error messages or references needed to continue, or "(none)"]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

${FORMAT}`;

const UPDATE_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.
Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- If something is no longer relevant, you may remove it

Use this EXACT format:

${FORMAT}`;

export class CompactionError extends Error {}

interface Msg {
  role?: string;
  content?: unknown;
  tool_calls?: { function?: { name?: string; arguments?: string } }[];
}

function parse(raw: string): Msg {
  try {
    const m = JSON.parse(raw) as Msg;
    return typeof m === 'object' && m !== null ? m : {};
  } catch {
    return {};
  }
}

function text(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === 'object' && p !== null && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('');
  }
  return '';
}

/** Pi's estimate: characters / 4, here over the stored JSON text of the message. */
export function estimateTokens(raw: string): number {
  return Math.ceil(raw.length / 4);
}

export function estimateAll(messages: readonly string[]): number {
  let n = 0;
  for (const m of messages) n += estimateTokens(m);
  return n;
}

/** The previous summary (without its file lists) when the history starts with one. */
export function previousSummaryOf(snapshot: readonly string[]): string | undefined {
  if (snapshot.length === 0) return undefined;
  const first = parse(snapshot[0]!);
  if (first.role !== 'user') return undefined;
  const body = text(first.content);
  if (body.startsWith(SUMMARY_PREFIX)) {
    const end = body.indexOf(SUMMARY_SUFFIX, SUMMARY_PREFIX.length);
    return body.slice(SUMMARY_PREFIX.length, end === -1 ? undefined : end).trim();
  }
  if (body.startsWith(LEGACY_PREFIX)) return body.replace(/^\[[^\]]*\]\s*/u, '').trim();
  return undefined;
}

const FILE_TAG = /<(read-files|modified-files)>\n([\s\S]*?)\n<\/\1>/gu;

function stripFileLists(summary: string): { summary: string; read: string[]; modified: string[] } {
  const read: string[] = [];
  const modified: string[] = [];
  const stripped = summary.replace(FILE_TAG, (_all, tag: string, body: string) => {
    const files = body.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    (tag === 'read-files' ? read : modified).push(...files);
    return '';
  }).trim();
  return { summary: stripped, read, modified };
}

export interface CutPoint {
  /** Index of the first message kept verbatim. */
  firstKept: number;
  /** The cut is inside a turn (at an assistant message). */
  splitTurn: boolean;
}

/**
 * Pi's findCutPoint over stored messages, from `start` (after a previous
 * summary). Returns `firstKept === start` when nothing older can be cut.
 */
export function findCutPoint(snapshot: readonly string[], start: number, keepRecentTokens: number): CutPoint {
  const cutPoints: number[] = [];
  for (let i = start; i < snapshot.length; i++) {
    const role = parse(snapshot[i]!).role;
    if (role === 'user' || role === 'assistant') cutPoints.push(i);
  }
  if (cutPoints.length === 0) return { firstKept: start, splitTurn: false };
  let cut = cutPoints[0]!;
  let acc = 0;
  for (let i = snapshot.length - 1; i >= start; i--) {
    acc += estimateTokens(snapshot[i]!);
    if (acc >= keepRecentTokens) {
      cut = cutPoints.find((c) => c >= i) ?? cutPoints[cutPoints.length - 1]!;
      break;
    }
  }
  const splitTurn = parse(snapshot[cut] ?? '{}').role === 'assistant';
  return { firstKept: cut, splitTurn };
}

/** Pi's serializeConversation for stored chat-completions messages. */
export function serializeMessages(messages: readonly string[]): string {
  const parts: string[] = [];
  for (const raw of messages) {
    const m = parse(raw);
    if (m.role === 'user') {
      const t = text(m.content).trim();
      if (t !== '') parts.push(`[User]: ${t}`);
    } else if (m.role === 'assistant') {
      const t = text(m.content).trim();
      if (t !== '') parts.push(`[Assistant]: ${t}`);
      const calls = (m.tool_calls ?? []).map((c) => {
        const args = c.function?.arguments ?? '';
        return `${c.function?.name ?? '?'}(${args.length > TOOL_ARGS_MAX_CHARS ? `${args.slice(0, TOOL_ARGS_MAX_CHARS)}…` : args})`;
      });
      if (calls.length > 0) parts.push(`[Assistant tool calls]: ${calls.join('; ')}`);
    } else if (m.role === 'tool') {
      const t = text(m.content);
      if (t !== '') {
        const cut = t.length > TOOL_RESULT_MAX_CHARS
          ? `${t.slice(0, TOOL_RESULT_MAX_CHARS)}\n\n[... ${t.length - TOOL_RESULT_MAX_CHARS} more characters truncated]`
          : t;
        parts.push(`[Tool result]: ${cut}`);
      }
    }
  }
  return parts.join('\n\n');
}

/** Files read and changed by tool calls in these messages. */
export function fileOperations(messages: readonly string[]): { read: Set<string>; modified: Set<string> } {
  const read = new Set<string>();
  const modified = new Set<string>();
  for (const raw of messages) {
    const m = parse(raw);
    for (const c of m.tool_calls ?? []) {
      const name = c.function?.name;
      let path: unknown;
      try {
        path = (JSON.parse(c.function?.arguments ?? '{}') as { path?: unknown }).path;
      } catch {
        continue;
      }
      if (typeof path !== 'string' || path === '') continue;
      if (name === 'read') read.add(path);
      else if (name === 'write' || name === 'edit') modified.add(path);
    }
  }
  return { read, modified };
}

export interface CompactInput {
  snapshot: readonly string[];
  keepRecentTokens: number;
  /** Largest prompt the summary request may send, in tokens. */
  maxPromptTokens: number;
  config: Config;
  signal: AbortSignal;
  fetchImpl?: FetchLike;
  connection?: ConversationOptions;
  focus?: string;
  todos?: readonly TodoItem[];
}

export interface CompactOutput {
  /** New stored messages: the summary message, then the kept tail. */
  messages: string[];
  summary: string;
  summarized: number;
  kept: number;
  usage: { promptTokens: number; completionTokens: number } | null;
}

/**
 * Summarize everything before the cut point and return the compacted history.
 * @returns null when there is nothing older than the kept tail to summarize.
 * @throws CompactionError when the summary request fails or is unusable.
 */
export async function compactHistory(input: CompactInput): Promise<CompactOutput | null> {
  const { snapshot } = input;
  const previous = previousSummaryOf(snapshot);
  const start = previous === undefined ? 0 : 1;
  const cut = findCutPoint(snapshot, start, input.keepRecentTokens);
  if (cut.firstKept <= start) return null;
  const older = snapshot.slice(start, cut.firstKept);
  const tail = snapshot.slice(cut.firstKept);

  const prev = previous === undefined ? undefined : stripFileLists(previous);
  const ops = fileOperations(older);
  for (const f of prev?.read ?? []) ops.read.add(f);
  for (const f of prev?.modified ?? []) ops.modified.add(f);

  let conversation = serializeMessages(older);
  // Keep the newest part when the serialized history is still larger than one request may be.
  const budgetChars = Math.max(8_000, input.maxPromptTokens * 4 - (prev?.summary.length ?? 0) - 6_000);
  if (conversation.length > budgetChars) {
    conversation = `[... ${conversation.length - budgetChars} earlier characters omitted]\n\n${conversation.slice(-budgetChars)}`;
  }
  let prompt = `<conversation>\n${conversation}\n</conversation>\n\n`;
  if (prev !== undefined) prompt += `<previous-summary>\n${prev.summary}\n</previous-summary>\n\n`;
  prompt += prev === undefined ? SUMMARIZATION_PROMPT : UPDATE_PROMPT;
  if (cut.splitTurn) prompt += '\n\nThe last request above is still in progress; later messages of it are kept separately. Put that request in Goal and its progress in In Progress.';
  if (input.focus !== undefined && input.focus.trim() !== '') prompt += `\n\nAdditional focus: ${input.focus.trim()}`;

  let turn;
  try {
    turn = await completeStandalone(input.config, SUMMARIZATION_SYSTEM_PROMPT, prompt, input.signal, input.fetchImpl, input.connection);
  } catch (err) {
    if (input.signal.aborted) throw err;
    throw new CompactionError(`summary request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (turn.finishReason === 'length') throw new CompactionError('summary hit the token cap and is incomplete');
  if (turn.toolCalls.length > 0) throw new CompactionError('the model tried to call a tool instead of summarizing');
  const summary = turn.content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/u, '').trim();
  if (summary === '') throw new CompactionError('the model returned an empty summary');

  const readOnly = [...ops.read].filter((f) => !ops.modified.has(f)).sort();
  const modified = [...ops.modified].sort();
  let full = summary;
  if (readOnly.length > 0) full += `\n\n<read-files>\n${readOnly.join('\n')}\n</read-files>`;
  if (modified.length > 0) full += `\n\n<modified-files>\n${modified.join('\n')}\n</modified-files>`;
  let message = `${SUMMARY_PREFIX}${full}${SUMMARY_SUFFIX}`;
  const todos = input.todos ?? [];
  if (todos.length > 0) message += `\n\nCurrent task checklist (keep it updated with todo):\n${todos.map((t) => `- [${t.status}] ${t.title}`).join('\n')}`;
  if (tail.length === 0) message += '\n\nContinue with the task from where it stopped.';
  return {
    messages: [JSON.stringify({ role: 'user', content: message }), ...tail],
    summary: full,
    summarized: older.length,
    kept: tail.length,
    usage: turn.usage ? { promptTokens: turn.usage.promptTokens, completionTokens: turn.usage.completionTokens } : null,
  };
}
