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
  assert.match(results[1]!, /unknown tool "nope"; valid tools: read, write, edit, grep, glob, shell/);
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

test('wall clock timeout', async () => {
  const srv = await startFakeServer(() => ({ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command: process.platform === 'win32' ? 'Start-Sleep 5' : 'sleep 5' }) }] }));
  const dir = tmpDir();
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: dir, transcriptFile: null });
  await runTurns(s, 'go', { ...limits, wallClockS: 1 });
  await srv.close();
  assert.equal(s.result, 'timeout');
});
