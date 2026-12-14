/**
 * NInfer probe (plan §7.4, AiAgentGuide/TaskPlans/M0.md T0.4).
 * Sends small, scripted requests through the logging proxy and saves raw
 * responses. Read the results, then write AiAgentGuide/NInferNotes.md.
 *
 * Usage: node bench/probe/probe.mjs <models|usage|stream|cache|replay|tools|thinking|lanes|evict|all>
 * Env:   PROBE_BASE (http://127.0.0.1:8081/v1, the proxy), PROBE_MODEL (from /models)
 * Never restarts or reconfigures the server.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.PROBE_BASE ?? 'http://127.0.0.1:8081/v1').replace(/\/+$/, '');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const DAY = new Date().toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });
let MODEL = process.env.PROBE_MODEL ?? null;

const save = (name, data) => {
  const file = path.join(OUT, `${DAY}-${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  console.log(`  saved ${path.relative(process.cwd(), file)}`);
};

async function model() {
  if (MODEL) return MODEL;
  const r = await fetch(`${BASE}/models`);
  const j = await r.json();
  MODEL = j.data?.[0]?.id ?? 'unknown';
  return MODEL;
}

/** POST and return {status, ms, ttfbMs, json|events, text}. */
async function post(body, { stream = false, usage = true } = {}) {
  // NInfer sends no usage on a stream unless stream_options.include_usage is set (stream probe, 2026-12-14).
  if (stream && usage && !body.stream_options) body = { ...body, stream_options: { include_usage: true } };
  const started = Date.now();
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: await model(), temperature: 0, ...body, stream }),
  });
  const reader = res.body.getReader();
  const chunks = [];
  let ttfbMs = null;
  let ttftMs = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    ttfbMs ??= Date.now() - started;
    // The first byte is often an empty role chunk sent before prefill; time the first generated token too.
    if (ttftMs === null && /"(content|reasoning_content)":"[^"]|"tool_calls"|"choices":\[\{"index":0,"message"/.test(Buffer.from(value).toString('utf8'))) ttftMs = Date.now() - started;
    chunks.push(Buffer.from(value));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const out = { status: res.status, contentType: res.headers.get('content-type'), ms: Date.now() - started, ttfbMs, ttftMs, text };
  if (stream || out.contentType?.includes('event-stream')) {
    out.events = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter((p) => p && p !== '[DONE]').map((p) => { try { return JSON.parse(p); } catch { return { unparsed: p }; } });
    out.sawDone = text.includes('[DONE]');
    out.usage = out.events.findLast?.((e) => e.usage)?.usage ?? null;
    out.content = out.events.map((e) => e.choices?.[0]?.delta?.content ?? '').join('');
  } else {
    try { out.json = JSON.parse(text); } catch { /* keep text */ }
    out.usage = out.json?.usage ?? null;
    out.content = out.json?.choices?.[0]?.message?.content ?? '';
  }
  return out;
}

const brief = (r) => ({ status: r.status, ms: r.ms, ttfbMs: r.ttfbMs, ttftMs: r.ttftMs, usage: r.usage, content: String(r.content ?? '').slice(0, 200) });
const filler = (tokens) => {
  const words = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon'.split(' ');
  const out = [];
  for (let i = 0; i < tokens; i++) out.push(words[i % words.length] + (i % 17 === 0 ? `-${i}` : ''));
  return `Reference text (ignore unless asked):\n${out.join(' ')}`;
};

const READ_TOOL = { type: 'function', function: { name: 'read', description: 'Read a text file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } };
const EDIT_TOOL = { type: 'function', function: { name: 'edit', description: 'Replace exact text in a file.', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } }, required: ['path', 'old_string', 'new_string'] } } };

const probes = {
  async models() {
    const r = await fetch(`${BASE}/models`);
    const j = await r.json();
    save('models', j);
    console.log(`  model id: ${j.data?.map((m) => m.id).join(', ')}`);
  },

  async usage() {
    const r = await post({ messages: [{ role: 'user', content: 'Reply with OK' }] });
    save('usage', r);
    console.log('  non-streamed usage:', JSON.stringify(r.usage));
  },

  async stream() {
    const a = await post({ messages: [{ role: 'user', content: 'Reply with OK' }] }, { stream: true, usage: false });
    const b = await post({ messages: [{ role: 'user', content: 'Reply with OK' }], stream_options: { include_usage: true } }, { stream: true });
    save('stream', { withoutStreamOptions: a, withStreamOptions: b });
    const where = (r) => r.events.findIndex((e) => e.usage);
    console.log(`  usage without stream_options: ${a.usage ? `chunk ${where(a)} of ${a.events.length}` : 'absent'}; [DONE] ${a.sawDone}`);
    console.log(`  usage with stream_options:    ${b.usage ? `chunk ${where(b)} of ${b.events.length}` : 'absent'}; [DONE] ${b.sawDone}`);
  },

  async cache() {
    const results = {};
    for (const size of [3000, 30000]) {
      const messages = [{ role: 'system', content: `You are terse. ${filler(size)}` }, { role: 'user', content: 'Say one word.' }];
      const turns = [];
      for (let t = 1; t <= 3; t++) {
        const r = await post({ messages, max_tokens: 20 }, { stream: true });
        turns.push(brief(r));
        messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: `Another word, number ${t + 1}.` });
      }
      results[size] = turns;
      console.log(`  ${size}-token system:`, turns.map((t) => `prompt ${t.usage?.prompt_tokens} cached ${t.usage?.prompt_tokens_details?.cached_tokens ?? t.usage?.cached_tokens ?? '?'} ttft ${t.ttftMs}ms`).join(' | '));
    }
    save('cache', results);
    console.log('  Now match these times to `request: ... prefill <s> s` lines in logs\\ninfer-qwen4-task.log.');
  },

  async replay() {
    const results = {};
    for (const thinking of [false, true]) {
      const kw = { chat_template_kwargs: { enable_thinking: thinking } };
      const messages = [{ role: 'system', content: `Use tools when asked. ${filler(2000)}` }, { role: 'user', content: 'Read the file notes.txt.' }];
      const r1 = await post({ messages, tools: [READ_TOOL], ...kw }, { stream: true });
      const calls = [];
      for (const e of r1.events) for (const d of e.choices?.[0]?.delta?.tool_calls ?? []) {
        const slot = (calls[d.index ?? 0] ??= { id: '', name: '', arguments: '' });
        if (d.id) slot.id = d.id;
        if (d.function?.name) slot.name += d.function.name;
        if (d.function?.arguments) slot.arguments += d.function.arguments;
      }
      const assistant = { role: 'assistant', content: r1.content || null };
      if (calls.length) assistant.tool_calls = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }));
      messages.push(assistant);
      if (calls.length) messages.push({ role: 'tool', tool_call_id: calls[0].id, content: 'line 1: hello' });
      else messages.push({ role: 'user', content: 'ok' });
      const r2 = await post({ messages, tools: [READ_TOOL], ...kw }, { stream: true });
      results[thinking ? 'thinkingOn' : 'thinkingOff'] = { turn1: brief(r1), toolCalls: calls, reasoningChars: r1.events.map((e) => e.choices?.[0]?.delta?.reasoning_content ?? '').join('').length, turn2: brief(r2) };
      const u2 = r2.usage;
      console.log(`  thinking ${thinking ? 'on ' : 'off'}: turn 2 prompt ${u2?.prompt_tokens} cached ${u2?.prompt_tokens_details?.cached_tokens ?? '?'} (turn 1 prompt+completion ${(r1.usage?.prompt_tokens ?? 0) + (r1.usage?.completion_tokens ?? 0)})`);
    }
    save('replay', results);
  },

  async tools() {
    const cases = [
      { name: 'simple', tools: [READ_TOOL], prompt: 'Read the file src/app.ts.' },
      { name: 'windows-path', tools: [READ_TOOL], prompt: 'Read the file C:\\Users\\dev\\project\\src\\Program.cs exactly as written.' },
      { name: 'multiline-edit', tools: [EDIT_TOOL], prompt: 'In src/a.ts replace the two lines\n  if (x) {\n    return "a";\nwith\n  if (y) {\n    return \'b\';\nusing the edit tool.' },
      { name: 'quotes-braces', tools: [EDIT_TOOL], prompt: 'In config.json replace {"debug": false} with {"debug": true, "level": "info"} using the edit tool.' },
      { name: 'two-calls', tools: [READ_TOOL], prompt: 'Read both a.txt and b.txt. Call the tool twice in one reply.' },
      { name: 'big-content', tools: [EDIT_TOOL], prompt: 'Using edit on big.ts, replace "// TODO" with a 60-line TypeScript function that sorts an array with merge sort, with comments.' },
    ];
    const results = {};
    for (const c of cases) {
      const r = await post({ messages: [{ role: 'user', content: c.prompt }], tools: c.tools, chat_template_kwargs: { enable_thinking: false } }, { stream: true });
      results[c.name] = { prompt: c.prompt, events: r.events, content: r.content, usage: r.usage };
      const tc = r.events.flatMap((e) => e.choices?.[0]?.delta?.tool_calls ?? []);
      const finish = r.events.map((e) => e.choices?.[0]?.finish_reason).filter(Boolean).pop();
      const argType = [...new Set(tc.map((d) => typeof d.function?.arguments))].join('/');
      console.log(`  ${c.name}: ${new Set(tc.map((d) => d.index ?? 0)).size} call(s), arguments type ${argType || '-'}, finish ${finish}, text ${JSON.stringify(r.content.slice(0, 80))}`);
    }
    save('tools', results);
    console.log('  These raw responses are the fixtures for T4.1 (src/provider/fixtures/).');
  },

  async thinking() {
    const variants = { none: {}, top_level_off: { enable_thinking: false }, kwargs_off: { chat_template_kwargs: { enable_thinking: false } }, kwargs_on: { chat_template_kwargs: { enable_thinking: true } } };
    const results = {};
    for (const [name, extra] of Object.entries(variants)) {
      const r = await post({ messages: [{ role: 'user', content: 'What is 17 * 23? Answer with the number only.' }], ...extra }, { stream: true });
      const reasoning = r.events.map((e) => e.choices?.[0]?.delta?.reasoning_content ?? '').join('');
      results[name] = { ...brief(r), reasoningChars: reasoning.length, thinkTag: /<think>/.test(r.content) };
      console.log(`  ${name}: completion ${r.usage?.completion_tokens}, reasoning chars ${reasoning.length}, <think> in content ${/<think>/.test(r.content)}`);
    }
    save('thinking', results);
  },

  async lanes() {
    const results = {};
    for (const between of [1, 3]) {
      const a = [{ role: 'system', content: `Conversation A. ${filler(10000)}` }, { role: 'user', content: 'One word please.' }];
      const turns = [];
      for (let t = 1; t <= 3; t++) {
        const r = await post({ messages: a, max_tokens: 10 }, { stream: true });
        turns.push(brief(r));
        a.push({ role: 'assistant', content: r.content }, { role: 'user', content: `Word ${t + 1}.` });
      }
      for (let i = 0; i < between; i++) turns.push({ side: true, ...brief(await post({ messages: [{ role: 'system', content: `Unrelated B${i}. ${filler(3000)}` }, { role: 'user', content: 'Hi' }], max_tokens: 5 }, { stream: true })) });
      turns.push({ afterSide: true, ...brief(await post({ messages: a, max_tokens: 10 }, { stream: true })) });
      results[`between${between}`] = turns;
      const last = turns[turns.length - 1];
      console.log(`  ${between} unrelated request(s) in between: A turn 4 prompt ${last.usage?.prompt_tokens} cached ${last.usage?.prompt_tokens_details?.cached_tokens ?? '?'} ttft ${last.ttftMs}ms`);
    }
    save('lanes', results);
  },

  async evict() {
    const a = [{ role: 'system', content: `Long conversation. ${filler(8000)}` }, { role: 'user', content: 'One word.' }];
    const turns = [];
    for (let t = 1; t <= 7; t++) {
      const r = await post({ messages: a, max_tokens: 10 }, { stream: true });
      turns.push(brief(r));
      console.log(`  turn ${t}: prompt ${r.usage?.prompt_tokens} cached ${r.usage?.prompt_tokens_details?.cached_tokens ?? '?'} ttft ${r.ttftMs}ms`);
      a.push({ role: 'assistant', content: r.content }, { role: 'user', content: `${filler(8000)}\nOne more word.` });
    }
    save('evict', turns);
    console.log('  Check the server log for checkpoint creation/eviction lines around these requests.');
  },
};

const which = process.argv[2];
if (!which || (which !== 'all' && !probes[which])) {
  console.error(`usage: node bench/probe/probe.mjs <${Object.keys(probes).join('|')}|all>`);
  process.exit(2);
}
for (const name of which === 'all' ? Object.keys(probes) : [which]) {
  console.log(`# ${name}`);
  try {
    await probes[name]();
  } catch (err) {
    console.error(`  ${name} failed: ${err.message}`);
    process.exitCode = 1;
  }
}
