import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callKey, coreCommand, NEAR_REPEAT_WARNING, NearRepeatGuard, ProgressGuard, RepeatGuard, SAME_OUTPUT_WARNING } from './guards.js';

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

/** Some of the 28 forms Qwen tried on 2026-12-14 for one command whose output never changed. */
const VARIANTS = [
  'git merge-file --help 2>&1 | Select-Object -First 2',
  'git merge-file --help 2>&1 | Select-Object -First 2; Write-Host "---exit:$LASTEXITCODE---"',
  'git merge-file --help 2>&1 | Select-Object -First 5',
  '$out = git merge-file --help 2>&1; $out | Select-Object -First 3',
  'git merge-file --help 2>&1 | Out-String -Width 200 | Select-Object -First 1',
  'git merge-file --help 2>&1 | ForEach-Object { $_.ToString() } | Select-Object -First 3',
  'git merge-file --help 2>&1 | Out-File -FilePath out.txt; Get-Content out.txt -TotalCount 3',
  'cmd /c "git merge-file --help 2>&1" | Select-Object -First 3; Write-Host "EXIT:$LASTEXITCODE"',
  'git merge-file --help 2>&1 | Select-Object -First 2 | ConvertTo-Json -Depth 3',
];

test('core command drops quoting, redirection, assignment, wrappers and output filters', () => {
  for (const v of VARIANTS) assert.equal(coreCommand(v), 'git merge-file --help', v);
  assert.equal(coreCommand('npm  test -- --grep "cart"'), 'npm test -- --grep cart');
  assert.notEqual(coreCommand('npm test'), coreCommand('npm run build'));
  assert.equal(coreCommand('git log -3 | head -n 5'), 'git log -3');
  assert.notEqual(coreCommand('git log | git shortlog'), 'git log', 'a real second command stays');
});

test('core command keeps distinct multi-statement commands separate', () => {
  assert.notEqual(
    coreCommand('cd repo; git diff blob1 blob2'),
    coreCommand('cd repo; git diff blob3 blob4'),
  );
  assert.notEqual(
    coreCommand('$base = git rev-parse :1:a.ts; git diff $base :2:a.ts'),
    coreCommand('$base = git rev-parse :1:a.ts; git diff $base :3:a.ts'),
  );
  assert.notEqual(
    coreCommand("$ErrorActionPreference = 'Continue'; git status"),
    coreCommand("$ErrorActionPreference = 'Continue'; git diff"),
  );
  assert.notEqual(
    coreCommand('git diff a b; cat file1.txt'),
    coreCommand('git diff a b; cat file2.txt'),
    'readback without a preceding file write stays part of the command',
  );
});

test('near-repeat guard: replaying the merge-file loop warns at 4 and stops at 6', () => {
  const g = new NearRepeatGuard();
  const verdicts = VARIANTS.slice(0, 6).map((v, i) => g.record(v, `output ${i}`));
  assert.deepEqual(verdicts.slice(0, 3), ['ok', 'ok', 'ok']);
  assert.deepEqual(verdicts[3], { warn: NEAR_REPEAT_WARNING });
  assert.equal(verdicts[4], 'ok');
  assert.deepEqual(verdicts[5], { fail: 'near_repeat' });
});

test('near-repeat guard: intermittent checks across other commands do not trip stuck', () => {
  const g = new NearRepeatGuard();
  for (let i = 0; i < 8; i++) {
    assert.equal(g.record('git status', `status ${i}`), 'ok');
    assert.equal(g.record(`git diff blob${i} blob${i + 1}`, `diff ${i}`), 'ok');
    assert.equal(g.record(`git show :1:file${i}.ts`, `show ${i}`), 'ok');
  }
});

test('near-repeat guard resets on a file change, so test-edit-test cycles are fine', () => {
  const g = new NearRepeatGuard();
  for (let i = 0; i < 10; i++) {
    assert.equal(g.record('npm test 2>&1 | Select-Object -Last 20', `fail ${i}`), 'ok');
    g.reset();
  }
});

test('same-output guard: different commands that keep returning the same error stop as stuck', () => {
  const g = new NearRepeatGuard();
  const err = 'fatal: ambiguous argument\nexit code 128';
  const verdicts = Array.from({ length: 8 }, (_, i) => g.record(`probe-${i}`, err));
  assert.deepEqual(verdicts[3], { warn: SAME_OUTPUT_WARNING });
  assert.equal(verdicts[6], 'ok');
  assert.deepEqual(verdicts[7], { fail: 'same_output' });
  assert.equal(new NearRepeatGuard().record('a', err), 'ok');
});

test('same-output guard: distinct commands succeeding silently do not trip stuck', () => {
  const g = new NearRepeatGuard();
  const silent = '(no output)\nexit code 0';
  for (let i = 0; i < 12; i++) {
    assert.equal(g.record(`git diff blob${i} blob${i + 1}`, silent), 'ok');
  }
});

test('progress guard: a reworded command is not progress', () => {
  const g = new ProgressGuard();
  assert.equal(g.noteShell(VARIANTS[0]!), true);
  for (const v of VARIANTS.slice(1)) assert.equal(g.noteShell(v), false, v);
});
