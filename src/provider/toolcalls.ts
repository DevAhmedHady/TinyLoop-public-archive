/**
 * Tool-call normalisation and repair (plan §5.3, TaskPlans/M4.md T4.1).
 * Pure functions: the loop decides what to do with the results.
 */
import { TOOL_NAMES } from '../prefix.js';

export interface RawToolCall {
  id: string;
  name: string;
  /** Exactly as received: replayed verbatim. */
  arguments: string;
}

export type ParsedArgs =
  | { ok: true; value: Record<string, unknown>; repaired: boolean }
  | { ok: false; error: string };

/** Accept arguments as a string or an object; keep the string for replay. */
export function argumentsToString(args: unknown): string {
  if (typeof args === 'string') return args;
  if (args === undefined || args === null) return '{}';
  return JSON.stringify(args);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function tryParse(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    if (isObject(v)) return v;
    // Some servers double-encode: "{\"path\":\"a\"}".
    if (typeof v === 'string') {
      const inner: unknown = JSON.parse(v);
      if (isObject(inner)) return inner;
    }
  } catch {
    /* fall through */
  }
  return undefined;
}

/** One cheap repair pass: fences, trailing commas, one missing closer. */
export function repairJson(text: string): string[] {
  const candidates: string[] = [];
  let t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence?.[1] !== undefined) t = fence[1].trim();
  candidates.push(t);
  const noTrailing = t.replace(/,\s*([}\]])/g, '$1');
  candidates.push(noTrailing);
  for (const base of [t, noTrailing]) {
    let depthCurly = 0;
    let depthSquare = 0;
    let inStr = false;
    let esc = false;
    for (const c of base) {
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depthCurly++;
      else if (c === '}') depthCurly--;
      else if (c === '[') depthSquare++;
      else if (c === ']') depthSquare--;
    }
    let fixed = base;
    if (inStr) fixed += '"';
    if (depthSquare === 1) fixed += ']';
    if (depthCurly === 1) fixed += '}';
    if (fixed !== base) candidates.push(fixed);
  }
  return candidates;
}

export function parseArguments(args: string): ParsedArgs {
  if (args.trim() === '') return { ok: true, value: {}, repaired: false };
  const direct = tryParse(args);
  if (direct) return { ok: true, value: direct, repaired: false };
  for (const candidate of repairJson(args)) {
    const v = tryParse(candidate);
    if (v) return { ok: true, value: v, repaired: true };
  }
  return { ok: false, error: 'arguments are not valid JSON' };
}

/**
 * Text fallback: a call written in the content instead of `tool_calls`.
 * Recognises `<tool_call>{...}</tool_call>` and a bare JSON object with
 * `name` and `arguments` (or `parameters`) naming one of our tools.
 */
export function extractTextToolCalls(content: string, turn: number): RawToolCall[] {
  const found: RawToolCall[] = [];
  const tagged = [...content.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)];
  const bodies = tagged.length > 0 ? tagged.map((m) => m[1] ?? '') : bareJsonObjects(content);
  for (const body of bodies) {
    const obj = tryParse(body) ?? repairJson(body).map(tryParse).find((v) => v !== undefined);
    if (!obj) continue;
    const name = obj['name'];
    const args = obj['arguments'] ?? obj['parameters'] ?? {};
    if (typeof name !== 'string' || !(TOOL_NAMES as readonly string[]).includes(name)) continue;
    found.push({ id: `fallback-${turn}-${found.length + 1}`, name, arguments: argumentsToString(args) });
  }
  return found;
}

function bareJsonObjects(content: string): string[] {
  const t = content.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  const body = fence?.[1] ?? t;
  return body.startsWith('{') && body.endsWith('}') && body.includes('"name"') ? [body] : [];
}
