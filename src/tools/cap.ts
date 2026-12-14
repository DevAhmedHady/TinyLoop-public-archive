/**
 * Output caps applied when a result is produced (plan §3.2 rule 2,
 * TaskPlans/M1.md T1.5). Written for TinyLoop rather than copied: dsh's
 * `output-retention` is a general retainer library; TinyLoop needs only
 * head/tail windows that never split a UTF-8 character, plus a spill file.
 */
import fs from 'node:fs';
import path from 'node:path';

/** About 2,000 tokens: no tool result reaching the model is longer. */
export const GLOBAL_CAP_CHARS = 7000;

export interface CapOptions {
  maxLines: number;
  maxChars: number;
  keep: 'head' | 'tail';
}

export interface Capped {
  text: string;
  truncated: boolean;
  keptLines: number;
  totalLines: number;
}

/** Never cut between a surrogate pair. */
function safeSlice(s: string, start: number, end: number): string {
  let a = Math.max(0, start);
  let b = Math.min(s.length, end);
  if (a > 0 && a < s.length && isLow(s.charCodeAt(a))) a++;
  if (b > 0 && b < s.length && isLow(s.charCodeAt(b))) b--;
  return s.slice(a, b);
}
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

export function capText(text: string, opts: CapOptions): Capped {
  const lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const totalLines = lines.length;
  let kept = opts.keep === 'head' ? lines.slice(0, opts.maxLines) : lines.slice(-opts.maxLines);
  let out = kept.join('\n');
  if (out.length > opts.maxChars) {
    if (opts.keep === 'head') {
      out = safeSlice(out, 0, opts.maxChars);
      const cut = out.lastIndexOf('\n');
      if (cut > opts.maxChars / 2) out = out.slice(0, cut);
    } else {
      out = safeSlice(out, out.length - opts.maxChars, out.length);
      const cut = out.indexOf('\n');
      if (cut !== -1 && cut < opts.maxChars / 2) out = out.slice(cut + 1);
    }
    kept = out.split('\n');
  }
  const truncated = kept.length < totalLines || out.length < text.replace(/\n$/, '').length;
  return { text: out, truncated, keptLines: kept.length, totalLines };
}

/** Write the full output next to the run; returns the path. */
export function spill(runDir: string, label: string, tool: string, full: string): string {
  const dir = path.join(runDir, 'out');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}-${tool}.txt`);
  fs.writeFileSync(file, full);
  return file;
}

/** Final safety net applied to every tool result. */
export function globalCap(text: string): string {
  if (text.length <= GLOBAL_CAP_CHARS) return text;
  const note = `\n[truncated: result was ${text.length} characters; only the first ${GLOBAL_CAP_CHARS} are shown]`;
  return safeSlice(text, 0, GLOBAL_CAP_CHARS - note.length) + note;
}
