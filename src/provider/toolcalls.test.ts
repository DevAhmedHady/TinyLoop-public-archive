import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argumentsToString, extractTextToolCalls, parseArguments } from './toolcalls.js';

test('arguments may arrive as a string or an object', () => {
  assert.equal(argumentsToString({ path: 'a' }), '{"path":"a"}');
  assert.equal(argumentsToString('{"path":"a"}'), '{"path":"a"}');
  assert.equal(argumentsToString(undefined), '{}');
});

test('repairs: fences, trailing commas, missing closer, double encoding', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['```json\n{"path":"a.txt"}\n```', { path: 'a.txt' }],
    ['{"path":"a.txt",}', { path: 'a.txt' }],
    ['{"command":"dir"', { command: 'dir' }],
    ['{"pattern":"x","path":"src"', { pattern: 'x', path: 'src' }],
    ['"{\\"path\\":\\"b\\"}"', { path: 'b' }],
    ['{"content":"line1\\nline2"', { content: 'line1\nline2' }],
  ];
  for (const [input, expected] of cases) {
    const r = parseArguments(input);
    assert.ok(r.ok, input);
    if (r.ok) assert.deepEqual(r.value, expected, input);
  }
  assert.deepEqual(parseArguments('{"path":"a"}'), { ok: true, value: { path: 'a' }, repaired: false });
  assert.equal(parseArguments('not json at all').ok, false);
  assert.deepEqual(parseArguments(''), { ok: true, value: {}, repaired: false });
});

test('text fallback finds <tool_call> blocks and bare JSON calls', () => {
  const tagged = 'I will read it.\n<tool_call>\n{"name": "read", "arguments": {"path": "src/a.ts"}}\n</tool_call>';
  const calls = extractTextToolCalls(tagged, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, 'read');
  assert.equal(calls[0]?.id, 'fallback-3-1');
  assert.deepEqual(JSON.parse(calls[0]!.arguments), { path: 'src/a.ts' });
  const bare = extractTextToolCalls('```json\n{"name":"shell","arguments":{"command":"dir"}}\n```', 1);
  assert.equal(bare[0]?.name, 'shell');
  assert.equal(extractTextToolCalls('{"name":"unknown_tool","arguments":{}}', 1).length, 0);
  assert.equal(extractTextToolCalls('Just a summary with {braces}.', 1).length, 0);
});

test('raw tool-call responses saved by the NInfer probe (T0.4) all parse or repair', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bench', 'probe', 'out');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('-tools.json')) : [];
  for (const f of files) {
    const cases = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Record<string, { events: { choices?: { delta?: { tool_calls?: { index?: number; function?: { arguments?: unknown } }[] } }[] }[]; content: string }>;
    for (const [name, c] of Object.entries(cases)) {
      const args = new Map<number, string>();
      for (const e of c.events) for (const d of e.choices?.[0]?.delta?.tool_calls ?? []) {
        args.set(d.index ?? 0, (args.get(d.index ?? 0) ?? '') + argumentsToString(d.function?.arguments ?? ''));
      }
      for (const a of args.values()) assert.ok(parseArguments(a).ok, `${f} ${name}: ${a.slice(0, 200)}`);
      if (args.size === 0) extractTextToolCalls(c.content, 1); // must not throw
    }
  }
});
