import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createSession, NOTE_CUT_OFF, NOTE_EMPTY, runTurns, skipCall, SKIPPED_TEXT, type CompactInfo } from './loop.js';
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

test('over the window: compacts and continues', async () => {
  const { s } = await run([{ toolCalls: [{ name: 'glob', arguments: '{"pattern":"*"}' }], usage: { prompt_tokens: 30000, completion_tokens: 5 } }, { content: '## Goal\nx' }, { content: 'done' }]);
  assert.equal(s.result, 'final');
});

test('budget exceeded when over the window and the summary fails', async () => {
  const { s } = await run([{ toolCalls: [{ name: 'glob', arguments: '{"pattern":"*"}' }], usage: { prompt_tokens: 30000, completion_tokens: 5 } }, { status: 500 }]);
  assert.equal(s.result, 'budget_exceeded');
  assert.match(s.error ?? '', /compaction failed/);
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
  assert.match(results[1]!, /unknown tool "nope"; valid tools: read, write, edit, grep, glob, shell, list, fetch, todo, subagent, ask_user, new_session/);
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

test('skipping a hung shell call cancels only that call; the turn goes on', async () => {
  const win = process.platform === 'win32';
  const command = win ? 'Write-Output started; Start-Sleep -Seconds 60' : 'echo started; sleep 60';
  const srv = await startFakeServer([{ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command }), id: 'c1' }] }, { content: 'moved on' }]);
  const dir = tmpDir();
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null });
  let seen = '';
  const started = Date.now();
  await runTurns(s, 'go', limits, undefined, {
    onToolOutput: (c, text) => { if (text.includes('started')) assert.equal(skipCall(s, c.id), true); },
    onToolCall: (_n, _a, _r, _c, _i, text) => { seen = text; },
  });
  await srv.close();
  assert.ok(Date.now() - started < 20000, 'the sleep was cut short');
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'moved on');
  assert.ok(seen.startsWith('error: '));
  assert.ok(seen.endsWith(SKIPPED_TEXT));
  assert.equal(skipCall(s), false, 'nothing runs now');
});

test('auto-compacts Pi-style: separate summary request, then summary + recent tail', async () => {
  const script: ScriptedTurn[] = [
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }], usage: { prompt_tokens: 5000, completion_tokens: 50 } },
    { toolCalls: [{ name: 'read', arguments: '{"path":"b.txt"}', id: 'c2' }], usage: { prompt_tokens: 12000, completion_tokens: 50 } },
    { toolCalls: [{ name: 'read', arguments: '{"path":"c.txt"}', id: 'c3' }], usage: { prompt_tokens: 21000, completion_tokens: 50 } },
    // Summary request (context 21,050 > 24,000 - 6,000 reserve)
    { content: '## Goal\nCheck all files\n## Progress\n### Done\n- [x] read a.txt, b.txt', usage: { prompt_tokens: 800, completion_tokens: 40 } },
    { content: 'All files checked.', usage: { prompt_tokens: 1500, completion_tokens: 20 } },
  ];
  const srv = await startFakeServer(script);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  fs.writeFileSync(path.join(dir, 'c.txt'), 'c\n');
  const notes: string[] = [];
  const compacted: CompactInfo[] = [];
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: path.join(dir, '.tinyloop', 'r', 't.jsonl') });
  await runTurns(s, 'check all files', { ...limits, keepRecentTokens: 40 }, undefined, { onNote: (n) => notes.push(n), onCompact: (i) => compacted.push(i) });
  await srv.close();
  assert.equal(s.result, 'final');
  assert.equal(s.finalText, 'All files checked.');
  assert.equal(compacted.length, 1);
  assert.equal(compacted[0]!.reason, 'threshold');
  assert.match(notes[0]!, /Compacted context \(threshold\)/);
  // The summary request is standalone: summarizer system prompt, serialized history, no tools, thinking off.
  const summaryBody = JSON.parse(srv.bodies[3]!) as { tools?: unknown; messages: { role: string; content: string }[]; chat_template_kwargs?: { enable_thinking: boolean } };
  assert.equal(summaryBody.tools, undefined);
  assert.equal(summaryBody.chat_template_kwargs?.enable_thinking, false);
  assert.equal(summaryBody.messages.length, 2);
  assert.match(summaryBody.messages[0]!.content, /context summarization assistant/);
  assert.match(summaryBody.messages[1]!.content, /<conversation>\n\[User\]: check all files/);
  // The next request: system + summary message + verbatim recent tail.
  const post = (JSON.parse(srv.bodies[4]!) as { messages: { role: string; content: string }[] }).messages;
  assert.ok(post.length >= 3 && post.length < 8, `expected compacted messages, got ${post.length}`);
  assert.match(post[1]!.content, /^The conversation history before this point was compacted into the following summary:/);
  assert.match(post[1]!.content, /read a\.txt, b\.txt/);
  assert.match(post[1]!.content, /<read-files>\na\.txt/);
  assert.notEqual(post[2]!.role, 'tool');
});

test('a failed summary never replaces history', async () => {
  const script: ScriptedTurn[] = [
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}', id: 'c1' }], usage: { prompt_tokens: 5000, completion_tokens: 50 } },
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt","offset":1}', id: 'c2' }], usage: { prompt_tokens: 21000, completion_tokens: 50 } },
    // The summary request tries to call a tool instead.
    { toolCalls: [{ name: 'read', arguments: '{"path":"a.txt"}' }] },
    { content: 'Done anyway.' },
  ];
  const srv = await startFakeServer(script);
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  const notes: string[] = [];
  const s = createSession({ config: testConfig({ baseUrl: srv.url }), workdir: dir, runDir: path.join(dir, '.tinyloop', 'r'), transcriptFile: null });
  await runTurns(s, 'check', { ...limits, keepRecentTokens: 10 }, undefined, { onNote: (n) => notes.push(n) });
  await srv.close();
  assert.equal(s.result, 'final');
  assert.match(notes[0]!, /Compaction failed: the model tried to call a tool/);
  // History is intact: user, assistant, tool, assistant, tool before the final request.
  const last = (JSON.parse(srv.bodies[3]!) as { messages: { role: string }[] }).messages;
  assert.equal(last.length, 6);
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
  assert.match(notes[0]!, /Compacted context \(overflow\)/);
});

test('no turn cap when maxTurns is 0 (Pi has none)', async () => {
  const loop: ScriptedTurn[] = Array.from({ length: 12 }, (_, i) => ({ toolCalls: [{ name: 'shell', arguments: JSON.stringify({ command: `echo ${i}` }) }] }));
  loop.push({ content: 'finished' });
  const { s } = await run(loop, {}, { ...limits, maxTurns: 0 });
  assert.equal(s.result, 'final');
  assert.equal(s.turns, 13);
});

test('read-only research is progress, not stuck', async () => {
  const files: Record<string, string> = {};
  const loop: ScriptedTurn[] = [];
  for (let i = 0; i < 10; i++) {
    files[`f${i}.txt`] = `${i}\n`;
    loop.push({ toolCalls: [{ name: 'read', arguments: JSON.stringify({ path: `f${i}.txt` }) }] });
  }
  loop.push({ content: 'read everything' });
  const { s } = await run(loop, files, { ...limits, maxTurns: 0 });
  assert.equal(s.result, 'final');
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
