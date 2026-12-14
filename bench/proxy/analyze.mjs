/**
 * Analysis for one proxy run (plan §7.2, task T0.3).
 * Reads a `.tinyloop/proxy/<run-id>/` directory written by proxy.mjs and
 * reports, per chat-completions request: SHA-256 of the full body and of the
 * raw `messages` value, whether the previous request's messages serialization
 * (minus its closing bracket) is a byte prefix of this one with messages only
 * appended, whether the raw `tools` value is
 * unchanged, body size, and the server-reported token counts.
 *
 * The messages/tools values are extracted as raw byte substrings — never
 * re-serialized — so the prefix check compares exactly what went on the wire.
 *
 * Usage: node bench/proxy/analyze.mjs <logDir> [--out <file.json>]
 * Exit: 0 when every request extends the previous one and tools are stable,
 * 1 when any check fails, 2 on bad input.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [logDirArg, ...rest] = process.argv.slice(2);
const outArg = rest.indexOf('--out');
if (!logDirArg || (outArg !== -1 && (outArg === rest.length - 1 || rest.length !== outArg + 2))) {
  console.error('usage: node bench/proxy/analyze.mjs <logDir> [--out <file.json>]');
  process.exit(2);
}
const logDir = path.resolve(logDirArg);
const outFile = path.resolve(outArg === -1 ? path.join(logDir, 'analysis.json') : rest[outArg + 1]);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Raw substring of the top-level value of `key` (an array or object, from its
 * opening bracket to its closing one) in a JSON body, or null.
 * @param {string} text
 * @returns {string | null}
 */
function extractRawValue(text, key) {
  const needle = `"${key}"`;
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(needle, from);
    if (at === -1) return null;
    let i = at + needle.length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === ':') {
      i++;
      while (i < text.length && /\s/.test(text[i])) i++;
      const open = text[i];
      const valueStart = i;
      if (open === '[' || open === '{') {
        const close = open === '[' ? ']' : '}';
        let depth = 0;
        let inStr = false;
        let esc = false;
        for (; i < text.length; i++) {
          const c = text[i];
          if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
          } else if (c === '"') inStr = true;
          else if (c === open) depth++;
          else if (c === close && --depth === 0) return text.slice(valueStart, i + 1);
        }
      }
    }
    from = at + needle.length;
  }
  return null;
}

/**
 * Raw text of the first element of a raw JSON array, or null.
 * @param {string} arrayText
 * @returns {string | null}
 */
function firstElementRaw(arrayText) {
  let i = 1;
  while (i < arrayText.length && /\s/.test(arrayText[i])) i++;
  const start = i;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (; i < arrayText.length; i++) {
    const c = arrayText[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (depth === 0) return start < i ? arrayText.slice(start, i).trimEnd() : null;
      if (--depth === 0) return arrayText.slice(start, i + 1);
    } else if (c === ',' && depth === 0) return arrayText.slice(start, i).trimEnd();
  }
  return null;
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

const requests = readJsonl(path.join(logDir, 'requests.jsonl'));
const usageBySeq = new Map(readJsonl(path.join(logDir, 'usage.jsonl')).map((r) => [r.seq, r]));
if (requests.length === 0) {
  console.error(`no requests.jsonl records in ${logDir}`);
  process.exit(2);
}

let baselineMessages = null; // inner text of the first chat request's messages (minus trailing ']')
let prevMessagesInner = null; // same, for the immediately preceding chat request
let baselineTools = null;
const rows = [];
let chainStable = true;
let firstBreak = null;

for (const rec of requests) {
  const bodyText = rec.bodyFile ? fs.readFileSync(path.join(logDir, rec.bodyFile), 'utf8') : '';
  const messagesRaw = extractRawValue(bodyText, 'messages');
  const toolsRaw = extractRawValue(bodyText, 'tools');
  const usage = usageBySeq.get(rec.seq)?.usage ?? null;
  const row = {
    seq: rec.seq,
    path: rec.path,
    method: rec.method,
    time: rec.time,
    status: usageBySeq.get(rec.seq)?.status ?? null,
    bodyBytes: rec.bodyBytes,
    bodySha256: bodyText ? sha256(bodyText) : null,
    isChatRequest: messagesRaw !== null,
    prefix: null, // null: not applicable; number: first divergent byte vs previous
    tools: null, // null: not applicable; true/false: same as baseline / differs
    messagesBytes: messagesRaw?.length ?? null,
    messagesSha256: messagesRaw ? sha256(messagesRaw) : null,
    // Frozen-prefix hash (plan §3.1): raw tools value + raw first message.
    // Identical across every request of a run, and across steps of a plan.
    prefixSha256: messagesRaw ? sha256(`${toolsRaw ?? ''}\n${firstElementRaw(messagesRaw) ?? ''}`) : null,
    firstByteMs: usageBySeq.get(rec.seq)?.firstByteMs ?? null,
    firstTokenMs: usageBySeq.get(rec.seq)?.firstTokenMs ?? null,
    totalMs: usageBySeq.get(rec.seq)?.totalMs ?? null,
    promptTokens: usage?.prompt_tokens ?? null,
    cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
    completionTokens: usage?.completion_tokens ?? null,
  };

  if (messagesRaw !== null) {
    // Append-only invariant: the previous messages serialization minus its
    // closing ']' must be a byte prefix of this one, and the next byte (if
    // any) must be ',' — messages are appended, never edited or dropped.
    const inner = messagesRaw.slice(0, -1);
    if (baselineMessages === null) {
      baselineMessages = inner;
      baselineTools = toolsRaw;
      row.prefix = 'baseline';
    } else {
      const prev = prevMessagesInner;
      let n = 0;
      const limit = Math.min(prev.length, inner.length);
      while (n < limit && prev[n] === inner[n]) n++;
      const extendsPrev = inner.startsWith(prev) && (n === inner.length || inner[n] === ',');
      // Report the divergence as a UTF-8 byte offset, not a UTF-16 index.
      row.prefix = extendsPrev ? 'extends-prev' : `DIVERGED at byte ${Buffer.byteLength(inner.slice(0, n))}`;
      if (!extendsPrev) {
        chainStable = false;
        firstBreak ??= rec.seq;
      }
    }
    prevMessagesInner = inner;
    row.tools = toolsRaw === baselineTools;
    if (!row.tools) chainStable = false;
  }
  rows.push(row);
}

const analysis = {
  runDir: logDir,
  analyzedAt: new Date().toISOString(),
  baselineMessagesSha256: baselineMessages ? sha256(baselineMessages) : null,
  prefixHashes: [...new Set(rows.map((r) => r.prefixSha256).filter(Boolean))],
  chainStable,
  firstBreak,
  requests: rows,
};
fs.writeFileSync(outFile, JSON.stringify(analysis, null, 2) + '\n');

const pad = (s, n) => String(s ?? '-').padEnd(n);
console.log(
  pad('seq', 5) + pad('status', 7) + pad('bodyB', 8) + pad('msgB', 8) +
  pad('prefix', 24) + pad('tools', 7) + pad('pfxHash', 10) + pad('prompt', 8) + pad('cached', 8) +
    pad('compl', 8) + pad('ttfbMs', 8) + pad('ttftMs', 8) + pad('totalMs', 8),
);
for (const r of rows) {
  console.log(
    pad(r.seq, 5) + pad(r.status, 7) + pad(r.bodyBytes, 8) + pad(r.messagesBytes, 8) +
    pad(r.prefix, 24) + pad(r.tools, 7) + pad(r.prefixSha256?.slice(0, 8), 10) + pad(r.promptTokens, 8) +
    pad(r.cachedTokens, 8) + pad(r.completionTokens, 8) + pad(r.firstByteMs, 8) + pad(r.firstTokenMs, 8) + pad(r.totalMs, 8),
  );
}
console.log(
  chainStable
    ? `OK: append-only chain held for ${rows.filter((r) => r.isChatRequest).length} chat requests`
    : `FAIL: prefix chain broken at request #${firstBreak}`,
);
console.log(`report: ${outFile}`);
process.exit(chainStable ? 0 : 1);