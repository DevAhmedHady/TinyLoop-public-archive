import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callKey, ProgressGuard, RepeatGuard } from './guards.js';

test('repeat guard warns at 3 and fails at 5 identical calls in a row', () => {
  const g = new RepeatGuard();
  const k = callKey('read', { path: 'a', offset: 1 });
  assert.equal(callKey('read', { offset: 1, path: 'a' }), k, 'key ignores argument order');
  assert.deepEqual([1, 2, 3, 4, 5].map(() => g.record(k)), ['ok', 'ok', 'warn', 'warn', 'fail']);
  assert.equal(g.record(callKey('read', { path: 'b' })), 'ok');
});

test('progress guard trips after 8 idle turns; new commands count as progress', () => {
  const g = new ProgressGuard();
  for (let i = 0; i < 7; i++) assert.equal(g.endTurn(false), false);
  assert.equal(g.endTurn(g.noteShell('dotnet build')), false);
  assert.equal(g.noteShell('dotnet  build'), false, 'whitespace-insensitive');
  for (let i = 0; i < 7; i++) g.endTurn(false);
  assert.equal(g.endTurn(false), true);
});
