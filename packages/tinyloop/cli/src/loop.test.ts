import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createSession, NOTE_CUT_OFF, NOTE_EMPTY, runTurns } from './loop.js';
import { startFakeServer, type ScriptedTurn } from './test/fake-server.js';
import { testConfig, tmpDir } from './test/helpers.js';

const limits = { maxTurns: 10, tokenBudget: 24000, wallClockS: 30 };

async function run(script: ScriptedTurn[], files: Record<string, string> = {}, lim = limits) {
  const srv = await startFakeServer(script);
  const dir = tmpDir();
  for (const [p, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, p), c);
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: path.join(dir, '.tinyloop', 'r', 't.jsonl') });
  await runTurns(s, 'do it', lim);
  await srv.close();
  const msgs = (i: number) => (JSON.parse(srv.bodies[i]!) as { messages: { role: string; content: string | null; tool_call_id?: string }[] }).messages;
  return { s, srv, dir, msgs };
}

test('tool turn then final turn', async () => {
  const { s, msgs, dir } = await run([{ toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }] }, { content: 'Summary: read it.' }], { 'a.txt': 'hello\n' });
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'Summary: read it.');
  const m = msgs(1);
  assert.equal(m[3]?.role, 'tool');
  assert.equal(m[3]?.tool_call_id, 'c1');
  assert.equal(m[3]?.content, '1\thello');
  assert.equal(s.totals.prompt, 200);
  const transcript = fs.readFileSync(path.join(dir, '.tinyloop', 'r', 't.jsonl'), 'utf8');
  assert.match(transcript, /"type":"tool"/);
  assert.match(transcript, /"type":"end","result":"final"/);
});

test('max turns', async () => {
  const loop = Array.from({ length: 5 }, (_, i) => ({ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command: `echo ${i}` }) }] }));
  const { s } = await run(loop, {}, { ...limits, maxTurns: 3 });
  assert.equal(s.result, 'max_turns');
  assert.equal(s.turns, 3);
});

test('budget exceeded uses the size of the conversation', async () => {
  const { s } = await run([{ toolCalls: [{ name: 'glob', arguments: '{"pattern":"*"}' }], usage: { prompt_tokens: 30000, completion_tokens: 5 } }]);
  assert.equal(s.result, 'budget_exceeded');
});

test('at most 4 calls run per turn; unknown tools and bad JSON get errors', async () => {
  const calls = [
    { name: 'glob', arguments: '{"pattern":"*.txt"}' },
    { name: 'nope', arguments: '{}' },
    { name: 'read', arguments: 'not json' },
    { name: 'read', arguments: '{"path":"a.txt",}' },
    { name: 'read', arguments: '{"path":"a.txt"}' },
  ];
  const { msgs } = await run([{ toolCalls: calls }, { content: 'done' }], { 'a.txt': 'x\n' });
  const results = msgs(1).filter((m) => m.role === 'tool').map((m) => m.content ?? '');
  assert.equal(results.length, 5);
  assert.match(results[0]!, /a\.txt/);
  assert.match(results[1]!, /unknown tool "nope"; valid tools: read, write, edit, grep, glob, shell, list, fetch, todo, subagent, ask_user/);
  assert.match(results[2]!, /Expected read\(path, offset\?, limit\?\)/);
  assert.equal(results[3], '1\tx', 'trailing comma repaired');
  assert.match(results[4]!, /at most 4 tool calls per turn/);
});

test('text fallback runs the call and replies as a user message', async () => {
  const { s, msgs } = await run([{ content: '<tool_call>{"name":"read","arguments":{"path":"a.txt"}}</tool_call>' }, { content: 'ok' }], { 'a.txt': 'z\n' });
  assert.equal(s.result, 'final');
  const m = msgs(1);
  assert.equal(m[2]?.role, 'assistant');
  assert.equal(m[3]?.role, 'user');
  assert.match(m[3]?.content ?? '', /Result of read:\n1\tz/);
});

test('cut-off call and empty turns', async () => {
  const { s, msgs } = await run([{ toolCalls: [{ name: 'write', arguments: '{"path":"a.txt","content":"aaa' }], finishReason: 'length' }, {}, {}]);
  assert.equal(s.result, 'model_error');
  assert.equal(msgs(1)[3]?.content, NOTE_CUT_OFF);
  assert.equal(msgs(2)[5]?.content, NOTE_EMPTY);
});

test('repeating the same call five times is stuck', async () => {
  const same = Array.from({ length: 6 }, () => ({ toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}' }] }));
  const { s, msgs } = await run(same, { 'a.txt': 'x\n' });
  assert.equal(s.result, 'stuck');
  assert.match(msgs(3).at(-1)?.content ?? '', /exact call 3 times/);
});

test('rewording one shell command over and over is stuck', async () => {
  const forms = ['git status', 'git status 2>&1', 'git  status | Select-Object -First 5', '$s = git status; $s', 'cmd /c "git status"', 'git status | Out-String', 'git status 2>&1 | head'];
  const { s, msgs } = await run(forms.map((command) => ({ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command }) }] })));
  assert.equal(s.result, 'stuck');
  assert.equal(s.turns, 6);
  assert.match(s.error ?? '', /different forms/);
  assert.match(msgs(4).at(-1)?.content ?? '', /several times in different forms/);
});

test('wall clock timeout', async () => {
  const srv = await startFakeServer(() => ({ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command: process.platform === 'win32' ? 'Start-Sleep 5' : 'sleep 5' }) }] }));
  const dir = tmpDir();
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: dir, transcriptFile: null });
  await runTurns(s, 'go', { ...limits, wallClockS: 1 });
  await srv.close();
  assert.equal(s.result, 'timeout');
});

test('loop events: request, deltas, tool start and finish with the model-visible text', async () => {
  const srv = await startFakeServer([{ toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }] }, { content: 'done' }]);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null });
  const log: string[] = [];
  await runTurns(s, 'go', limits, undefined, {
    onRequest: (n) => log.push(`request ${n}`),
    onDelta: (d) => { if (d.kind === 'text') log.push(`text ${d.text}`); },
    onToolStart: (c, i) => log.push(`start ${c.id} ${i}`),
    onToolCall: (name, _a, _r, c, i, text) => log.push(`done ${name} ${c.id} ${i} ${text}`),
  });
  await srv.close();
  assert.deepEqual(log.filter((l) => !l.startsWith('text')), ['request 1', 'start c1 0', 'done read c1 0 1\thello', 'request 2']);
  assert.equal(log.filter((l) => l.startsWith('text')).map((l) => l.slice(5)).join(''), 'done');
});

test('a restored session continues the conversation byte for byte', async () => {
  const srv = await startFakeServer([{ content: 'first answer' }, { content: 'second answer' }]);
  const dir = tmpDir();
  const opts = { config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null };
  const a = createSession(opts);
  await runTurns(a, 'one', limits);
  const b = createSession({ ...opts, restore: a.conversation.snapshot() });
  await runTurns(b, 'two', limits);
  await srv.close();
  const [b1, b2] = srv.bodies as [string, string];
  assert.ok(b2.startsWith(b1.slice(0, -2)));
  assert.equal(b.finalText, 'second answer');
});

test('live shell output reaches onToolOutput while the model still gets the capped result', async () => {
  const win = process.platform === 'win32';
  const command = win ? 'Write-Output live-one; Write-Output live-two' : 'echo live-one; echo live-two';
  const srv = await startFakeServer([{ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command }), id: 'c1' }] }, { content: 'done' }]);
  const dir = tmpDir();
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null });
  const live: string[] = [];
  let seen = '';
  await runTurns(s, 'go', limits, undefined, {
    onToolOutput: (c, text) => live.push(`${c.id}:${text}`),
    onToolCall: (_n, _a, _r, _c, _i, text) => { seen = text; },
  });
  await srv.close();
  assert.ok(live.length > 0 && live.every((l) => l.startsWith('c1:')));
  assert.match(live.map((l) => l.slice(3)).join(''), /live-one\r?\nlive-two/);
  assert.match(seen, /live-one\nlive-two\nexit code 0$/);
});

test('auto-compacts conversation when context approaches token budget', async () => {
  const script: ScriptedTurn[] = [
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }], usage: { prompt_tokens: 5000, completion_tokens: 50 } },
    { toolCalls: [{ name: 'read', arguments: '{"path":"b.txt"}', id: 'c2' }], usage: { prompt_tokens: 12000, completion_tokens: 50 } },
    { toolCalls: [{ name: 'read', arguments: '{"path":"c.txt"}', id: 'c3' }], usage: { prompt_tokens: 21000, completion_tokens: 50 } },
    // Compaction summary response (triggered at >= 80% of 24000 = 19200 with 7 stored messages)
    { content: 'Summary: read a.txt, b.txt and c.txt. Ready to finish.', usage: { prompt_tokens: 21500, completion_tokens: 40 } },
    // Next turn continues cleanly on the compacted conversation
    { content: 'All files checked.', usage: { prompt_tokens: 1500, completion_tokens: 20 } },
  ];
  const srv = await startFakeServer(script);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  fs.writeFileSync(path.join(dir, 'c.txt'), 'c\n');
  const notes: string[] = [];
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: path.join(dir, '.tinyloop', 'r', 't.jsonl') });
  await runTurns(s, 'check all files', limits, undefined, { onNote: (n) => notes.push(n) });
  await srv.close();
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'All files checked.');
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Auto-compacted conversation/);
  // Body index 4 is the post-compaction request: system + compacted summary + verbatim recent tail.
  const postCompact = (JSON.parse(srv.bodies[4]!) as { messages: { role: string; content: string }[] }).messages;
  assert.ok(postCompact.length >= 2 && postCompact.length < 8, `expected compacted messages, got ${postCompact.length}`);
  assert.match(postCompact[1]!.content, /\[Auto-compacted/);
  assert.match(postCompact[1]!.content, /Summary: read a\.txt, b\.txt and c\.txt/);
});

test('auto-compacts and retries on server context-length overflow error', async () => {
  const script: ScriptedTurn[] = [
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }], usage: { prompt_tokens: 4000, completion_tokens: 40 } },
    // Simulated local-server overflow error on the next request
    { status: 400, content: JSON.stringify({ error: { message: 'prompt exceeds maximum context length (8192)' } }) },
    // Compaction summary reply
    { content: '## Goal\nCheck a.txt\n## Next Steps\nAnswer user.', usage: { prompt_tokens: 1200, completion_tokens: 30 } },
    // Retried request succeeds
    { content: 'Recovered after overflow.', usage: { prompt_tokens: 900, completion_tokens: 20 } },
  ];
  const srv = await startFakeServer(script);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
  const notes: string[] = [];
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null });
  await runTurns(s, 'check a.txt', { ...limits, contextWindow: 8192 }, undefined, { onNote: (n) => notes.push(n) });
  await srv.close();
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'Recovered after overflow.');
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Auto-compacted conversation/);
});

test('plan and ask modes block mutating tools while allowing read, list and todo', async () => {
  const srv = await startFakeServer([
    {
      toolCalls: [
        { name: 'list', arguments: '{}', id: 'c1' },
        { name: 'todo', arguments: '{"items":[{"title":"Inspect","status":"done"}]}', id: 'c2' },
        { name: 'write', arguments: '{"path":"x.txt","content":"no"}', id: 'c3' },
        { name: 'shell', arguments: '{"command":"echo hi"}', id: 'c4' },
      ],
    },
    { content: 'Answered read-only.' },
  ]);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
  const s = createSession({
    config: testConfig({ baseUrl: srv.url }),
    workdir: dir,
    runDir: path.join(dir, '.tinyloop', 'r'),
    transcriptFile: null,
    mode: 'ask',
  });
  await runTurns(s, 'what is here?', limits);
  await srv.close();
  assert.equal(s.result, 'final');
  const m = (JSON.parse(srv.bodies[1]!) as { messages: { role: string; content: string }[] }).messages;
  const toolMsgs = m.filter((x) => x.role === 'tool').map((x) => x.content);
  assert.match(toolMsgs[0]!, /a\.txt/);
  assert.match(toolMsgs[1]!, /Checklist \(1\/1 done\)/);
  assert.match(toolMsgs[2]!, /Ask mode is read-only/);
  assert.match(toolMsgs[3]!, /Ask mode is read-only/);
});

test('subagent tool is optional and delegates to an isolated child session when enabled', async () => {
  const srv = await startFakeServer([
    // Parent calls subagent
    { toolCalls: [{ name: 'subagent', arguments: '{"task":"summarize a.txt"}', id: 'c1' }] },
    // Child session reads and answers
    { content: 'Child found: a.txt says hello.' },
    // Parent uses child summary to answer
    { content: 'Done using sub-agent.' },
  ]);
  const dir = tmpDir();
  const s = createSession({
    config: testConfig({ baseUrl: srv.url }),
    workdir: dir,
    runDir: path.join(dir, '.tinyloop', 'r'),
    transcriptFile: null,
    subagents: true,
  });
  await runTurns(s, 'check via subagent', limits);
  await srv.close();
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'Done using sub-agent.');
  const parentTurn2 = (JSON.parse(srv.bodies[2]!) as { messages: { role: string; content: string }[] }).messages;
  assert.equal(parentTurn2.at(-1)?.content, 'Child found: a.txt says hello.');
});
