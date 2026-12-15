/**
 * Streaming chat-completions client with an append-only request body
 * (plan §5.1, TaskPlans/M1.md T1.2).
 *
 * Every message is serialised exactly once, when it is added, and the body is
 * the concatenation of a constant head and the stored strings. Before each
 * request the client asserts that the new body extends the previous one byte
 * for byte; a failure is a harness bug and aborts the run.
 */
import type { Config } from '../config.js';
import type { Prefix } from '../prefix.js';
import { SseParser } from './sse.js';
import { argumentsToString, type RawToolCall } from './toolcalls.js';

export interface Usage {
  promptTokens: number;
  cachedTokens: number | null;
  completionTokens: number;
}

export interface AssistantTurn {
  content: string;
  reasoning: string;
  toolCalls: RawToolCall[];
  finishReason: string | null;
  usage: Usage | null;
  firstByteMs: number | null;
  totalMs: number;
  requestBytes: number;
}

/** One streamed piece of an assistant turn, for live display (G3.2). */
export type StreamDelta =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool'; index: number; id: string; name: string; argumentsDelta: string };

/** Options that never change the request body (so never the prefix hash). */
export interface ConversationOptions {
  /** Sent as `Authorization: Bearer <apiKey>`; never stored or logged. */
  apiKey?: string;
  /** Extra request headers, for example a provider's own auth header. */
  headers?: Record<string, string>;
}

export class PrefixBrokenError extends Error {}
export class ModelError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const CLOSE = ']}';

export function buildHead(config: Config, prefix: Prefix): string {
  const parts: string[] = [
    `"model":${JSON.stringify(config.model)}`,
    '"stream":true',
  ];
  if (config.streamUsage) parts.push('"stream_options":{"include_usage":true}');
  parts.push(`"temperature":${JSON.stringify(config.temperature)}`);
  parts.push(`"top_p":${JSON.stringify(config.top_p)}`);
  parts.push(`"max_tokens":${JSON.stringify(config.max_tokens)}`);
  const on = config.thinking === 'on';
  if (config.thinkingField === 'chat_template_kwargs') {
    parts.push(`"chat_template_kwargs":{"enable_thinking":${on}}`);
  } else if (config.thinkingField === 'enable_thinking') {
    parts.push(`"enable_thinking":${on}`);
  }
  parts.push('"tool_choice":"auto"');
  parts.push(`"tools":${prefix.toolsJson}`);
  return `{${parts.join(',')},"messages":[${prefix.systemMessageJson}`;
}

export interface FetchLike {
  (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<Response>;
}

export class Conversation {
  private readonly head: string;
  private readonly stored: string[] = [];
  private lastOpenBody: string | null = null;
  readonly #headers: Record<string, string>;
  readonly url: string;

  constructor(
    readonly config: Config,
    readonly prefix: Prefix,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
    options: ConversationOptions = {},
  ) {
    this.head = buildHead(config, prefix);
    this.url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.#headers = { ...options.headers, 'content-type': 'application/json', accept: 'text/event-stream' };
    if (options.apiKey) this.#headers['authorization'] = `Bearer ${options.apiKey}`;
  }

  /**
   * The stored messages, each the exact JSON text that is sent. Saving these
   * and passing them to {@link restore} continues the conversation with a
   * body that extends the saved one byte for byte (resume, G3.2).
   */
  snapshot(): string[] {
    return [...this.stored];
  }

  /**
   * Load saved messages into an empty conversation. Each entry must be one
   * JSON object (as {@link snapshot} returned it). The next request must
   * extend the restored body.
   */
  restore(messages: readonly string[]): void {
    if (this.stored.length > 0) throw new Error('restore needs an empty conversation');
    for (const m of messages) {
      const parsed: unknown = JSON.parse(m);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('restore: each message must be a JSON object');
      this.stored.push(m);
    }
    this.lastOpenBody = this.stored.length === 0 ? null : this.openBody();
  }

  /**
   * Replace stored messages with a compacted history and reset the append-only
   * baseline so subsequent requests extend the compacted body byte for byte.
   */
  compact(messages: readonly string[]): void {
    this.stored.length = 0;
    for (const m of messages) this.stored.push(m);
    this.lastOpenBody = null;
  }

  get messageCount(): number {
    return this.stored.length;
  }

  addUser(text: string): void {
    this.stored.push(JSON.stringify({ role: 'user', content: text }));
  }

  addToolResult(toolCallId: string, text: string): void {
    this.stored.push(JSON.stringify({ role: 'tool', tool_call_id: toolCallId, content: text }));
  }

  /**
   * Store an assistant turn for replay. `tool_calls` keep the server's ids and
   * the original `arguments` strings. Reasoning is not replayed.
   */
  addAssistant(content: string, toolCalls: RawToolCall[]): void {
    const msg: Record<string, unknown> = { role: 'assistant', content: content === '' && toolCalls.length > 0 ? null : content };
    if (toolCalls.length > 0) {
      msg['tool_calls'] = toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.arguments },
      }));
    }
    this.stored.push(JSON.stringify(msg));
  }

  /** The exact body the next request would send. */
  body(): string {
    return this.openBody() + CLOSE;
  }

  private openBody(): string {
    return this.stored.length === 0 ? this.head : `${this.head},${this.stored.join(',')}`;
  }

  async send(signal: AbortSignal, onDelta?: (delta: StreamDelta) => void): Promise<AssistantTurn> {
    const open = this.openBody();
    if (!open.startsWith(this.head) || (this.lastOpenBody !== null && !open.startsWith(this.lastOpenBody))) {
      throw new PrefixBrokenError('request body does not extend the previous request');
    }
    this.lastOpenBody = open;
    const body = open + CLOSE;
    const started = Date.now();
    const response = await this.post(body, signal);
    return readResponse(response, started, Buffer.byteLength(body), onDelta);
  }

  private async post(body: string, signal: AbortSignal): Promise<Response> {
    const waits = [1000, 2000, 4000];
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.fetchImpl(this.url, {
          method: 'POST',
          headers: this.#headers,
          body,
          signal,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new ModelError(`HTTP ${res.status}: ${text.slice(0, 500)}`, res.status);
        }
        return res;
      } catch (err) {
        if (err instanceof ModelError || signal.aborted || !isConnectionError(err) || attempt >= waits.length) {
          if (err instanceof ModelError || signal.aborted) throw err;
          throw new ModelError(`request failed: ${describe(err)}`);
        }
        await new Promise((r) => setTimeout(r, waits[attempt]));
      }
    }
  }
}

/**
 * One standalone request outside the conversation: its own system prompt, one
 * user message, no tools and thinking off (Pi's summarization call). Used for
 * compaction summaries so the model cannot continue the task or call a tool,
 * and so the request does not need to fit the whole conversation.
 */
export async function completeStandalone(
  config: Config,
  system: string,
  user: string,
  signal: AbortSignal,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  options: ConversationOptions = {},
): Promise<AssistantTurn> {
  const parts: string[] = [
    `"model":${JSON.stringify(config.model)}`,
    '"stream":true',
  ];
  if (config.streamUsage) parts.push('"stream_options":{"include_usage":true}');
  parts.push('"temperature":0.3');
  parts.push(`"max_tokens":${JSON.stringify(config.max_tokens)}`);
  if (config.thinkingField === 'chat_template_kwargs') parts.push('"chat_template_kwargs":{"enable_thinking":false}');
  else if (config.thinkingField === 'enable_thinking') parts.push('"enable_thinking":false');
  const messages = JSON.stringify([{ role: 'system', content: system }, { role: 'user', content: user }]);
  const body = `{${parts.join(',')},"messages":${messages}}`;
  const headers: Record<string, string> = { ...options.headers, 'content-type': 'application/json', accept: 'text/event-stream' };
  if (options.apiKey) headers['authorization'] = `Bearer ${options.apiKey}`;
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const started = Date.now();
  const waits = [1000, 2000, 4000];
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchImpl(url, { method: 'POST', headers, body, signal });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ModelError(`HTTP ${res.status}: ${text.slice(0, 500)}`, res.status);
      }
      return await readResponse(res, started, Buffer.byteLength(body));
    } catch (err) {
      if (err instanceof ModelError || signal.aborted || !isConnectionError(err) || attempt >= waits.length) {
        if (err instanceof ModelError || signal.aborted) throw err;
        throw new ModelError(`request failed: ${describe(err)}`);
      }
      await new Promise((r) => setTimeout(r, waits[attempt]));
    }
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

function isConnectionError(err: unknown): boolean {
  const text = describe(err) + String((err as { cause?: { code?: string } })?.cause?.code ?? '');
  return /ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|other side closed|fetch failed|UND_ERR_SOCKET/i.test(text);
}

interface Accum {
  content: string;
  reasoning: string;
  calls: Map<number, { id: string; name: string; args: string }>;
  finishReason: string | null;
  usage: Usage | null;
}

function toUsage(u: unknown): Usage | null {
  if (typeof u !== 'object' || u === null) return null;
  const r = u as Record<string, unknown>;
  const details = r['prompt_tokens_details'] as Record<string, unknown> | undefined;
  const cached = details?.['cached_tokens'] ?? r['cached_tokens'];
  return {
    promptTokens: Number(r['prompt_tokens'] ?? 0),
    cachedTokens: typeof cached === 'number' ? cached : null,
    completionTokens: Number(r['completion_tokens'] ?? 0),
  };
}

type DeltaSink = ((delta: StreamDelta) => void) | undefined;

function applyChoice(acc: Accum, choice: Record<string, unknown>, isDelta: boolean, onDelta: DeltaSink): void {
  const part = (isDelta ? choice['delta'] : choice['message']) as Record<string, unknown> | undefined;
  if (part) {
    if (typeof part['content'] === 'string') {
      acc.content += part['content'];
      if (part['content'] !== '') onDelta?.({ kind: 'text', text: part['content'] });
    }
    if (typeof part['reasoning_content'] === 'string') {
      acc.reasoning += part['reasoning_content'];
      if (part['reasoning_content'] !== '') onDelta?.({ kind: 'reasoning', text: part['reasoning_content'] });
    }
    const calls = part['tool_calls'];
    if (Array.isArray(calls)) {
      calls.forEach((raw: unknown, i) => {
        const c = raw as Record<string, unknown>;
        const index = typeof c['index'] === 'number' ? c['index'] : i;
        const fn = (c['function'] ?? {}) as Record<string, unknown>;
        const slot = acc.calls.get(index) ?? { id: '', name: '', args: '' };
        if (typeof c['id'] === 'string' && c['id'] !== '') slot.id = c['id'];
        if (typeof fn['name'] === 'string') slot.name += fn['name'];
        let argumentsDelta = '';
        if (fn['arguments'] !== undefined) {
          argumentsDelta = typeof fn['arguments'] === 'string' ? fn['arguments'] : argumentsToString(fn['arguments']);
          slot.args += argumentsDelta;
        }
        acc.calls.set(index, slot);
        onDelta?.({ kind: 'tool', index, id: slot.id, name: slot.name, argumentsDelta });
      });
    }
  }
  if (typeof choice['finish_reason'] === 'string') acc.finishReason = choice['finish_reason'];
}

function applyPayload(acc: Accum, payload: Record<string, unknown>, isDelta: boolean, onDelta?: DeltaSink): void {
  const err = payload['error'];
  if (err) throw new ModelError(`server error: ${JSON.stringify(err).slice(0, 500)}`);
  const choices = payload['choices'];
  if (Array.isArray(choices) && choices[0]) applyChoice(acc, choices[0] as Record<string, unknown>, isDelta, onDelta);
  const usage = toUsage(payload['usage']);
  if (usage) acc.usage = usage;
}

async function readResponse(res: Response, started: number, requestBytes: number, onDelta?: DeltaSink): Promise<AssistantTurn> {
  const acc: Accum = { content: '', reasoning: '', calls: new Map(), finishReason: null, usage: null };
  let firstByteMs: number | null = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.body) throw new ModelError('empty response body');
  const reader = res.body.getReader();
  if (contentType.includes('application/json')) {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      firstByteMs ??= Date.now() - started;
      chunks.push(value);
    }
    applyPayload(acc, JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>, false, onDelta);
  } else {
    const parser = new SseParser();
    const handle = (payloads: string[]): void => {
      for (const p of payloads) {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(p) as Record<string, unknown>;
        } catch {
          continue;
        }
        applyPayload(acc, parsed, true, onDelta);
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      firstByteMs ??= Date.now() - started;
      handle(parser.push(value));
    }
    handle(parser.end());
  }
  const toolCalls: RawToolCall[] = [...acc.calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, c]) => ({ id: c.id || `call-${index}`, name: c.name, arguments: c.args }));
  return {
    content: acc.content,
    reasoning: acc.reasoning,
    toolCalls,
    finishReason: acc.finishReason,
    usage: acc.usage,
    firstByteMs,
    totalMs: Date.now() - started,
    requestBytes,
  };
}
