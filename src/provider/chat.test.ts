import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PREFIX } from '../prefix.js';
import { startFakeServer } from '../test/fake-server.js';
import { testConfig } from '../test/helpers.js';
import { Conversation, ModelError, PrefixBrokenError } from './chat.js';
import { SseParser } from './sse.js';

const CLOSE = ']}';

test('bodies are append-only and arguments are replayed verbatim', async () => {
  const odd = '{"path" :  "a\\\\b.txt" }';
  const srv = await startFakeServer([
    { toolCalls: [{ name: 'read', arguments: odd, id: 'abc' }], chunkBytes: 7 },
    { content: 'ok then', chunkBytes: 5 },
    { content: 'final' },
  ]);
  try {
    const conv = new Conversation(testConfig({ baseUrl: srv.url }), PREFIX);
    conv.addUser('hello');
    const t1 = await conv.send(AbortSignal.timeout(5000));
    assert.equal(t1.toolCalls[0]?.arguments, odd);
    assert.equal(t1.toolCalls[0]?.id, 'abc');
    assert.equal(t1.usage?.cachedTokens, 90);
    conv.addAssistant(t1.content, t1.toolCalls);
    conv.addToolResult('abc', 'file text');
    const t2 = await conv.send(AbortSignal.timeout(5000));
    assert.equal(t2.content, 'ok then');
    conv.addAssistant(t2.content, []);
    conv.addUser('more');
    await conv.send(AbortSignal.timeout(5000));
    const [b1, b2, b3] = srv.bodies as [string, string, string];
    assert.ok(b2.startsWith(b1.slice(0, -CLOSE.length)));
    assert.ok(b3.startsWith(b2.slice(0, -CLOSE.length)));
    const replayed = JSON.parse(b2) as { messages: { tool_calls?: { function: { arguments: string } }[] }[] };
    assert.equal(replayed.messages[2]?.tool_calls?.[0]?.function.arguments, odd);
    assert.ok(b1.includes(`"tools":${PREFIX.toolsJson},"messages":[${PREFIX.systemMessageJson},`));
  } finally {
    await srv.close();
  }
});

test('two tool calls in one turn are assembled by index', async () => {
  const srv = await startFakeServer([{ toolCalls: [{ name: 'read', arguments: '{"path":"a"}' }, { name: 'glob', arguments: '{"pattern":"*"}' }], chunkBytes: 3 }]);
  try {
    const conv = new Conversation(testConfig({ baseUrl: srv.url }), PREFIX);
    conv.addUser('x');
    const t = await conv.send(AbortSignal.timeout(5000));
    assert.deepEqual(t.toolCalls.map((c) => [c.name, c.arguments]), [['read', '{"path":"a"}'], ['glob', '{"pattern":"*"}']]);
  } finally {
    await srv.close();
  }
});

test('prefix assertion fires when history is mutated', async () => {
  const srv = await startFakeServer([{ content: 'a' }, { content: 'b' }]);
  try {
    const conv = new Conversation(testConfig({ baseUrl: srv.url }), PREFIX);
    conv.addUser('one');
    await conv.send(AbortSignal.timeout(5000));
    (conv as unknown as { stored: string[] }).stored[0] = '{"role":"user","content":"changed"}';
    await assert.rejects(conv.send(AbortSignal.timeout(5000)), PrefixBrokenError);
  } finally {
    await srv.close();
  }
});

test('HTTP errors become ModelError; refused connections are retried then fail', async () => {
  const srv = await startFakeServer([{ status: 500 }]);
  try {
    const conv = new Conversation(testConfig({ baseUrl: srv.url }), PREFIX);
    conv.addUser('x');
    await assert.rejects(conv.send(AbortSignal.timeout(5000)), (e: unknown) => e instanceof ModelError && e.status === 500);
  } finally {
    await srv.close();
  }
  let calls = 0;
  const fetchImpl = async (): Promise<Response> => {
    calls++;
    if (calls < 2) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    return new Response('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const conv = new Conversation(testConfig(), PREFIX, fetchImpl);
  conv.addUser('x');
  const t = await conv.send(AbortSignal.timeout(10000));
  assert.equal(t.content, 'hi');
  assert.equal(calls, 2);
});

test('SSE parser handles lines split across chunks and CRLF', () => {
  const p = new SseParser();
  const enc = new TextEncoder();
  const text = 'data: {"a":1}\r\n\r\ndata: {"b":"é"}\n\ndata: [DONE]\n\n';
  const bytes = enc.encode(text);
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) out.push(...p.push(bytes.subarray(i, i + 3)));
  out.push(...p.end());
  assert.deepEqual(out, ['{"a":1}', '{"b":"é"}']);
});
