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

test('near-repeat guard: replaying the merge-file loop warns at 4 and stops at 6', () => {
  const g = new NearRepeatGuard();
  const verdicts = VARIANTS.slice(0, 6).map((v, i) => g.record(v, `output ${i}`));
  assert.deepEqual(verdicts.slice(0, 3), ['ok', 'ok', 'ok']);
  assert.deepEqual(verdicts[3], { warn: NEAR_REPEAT_WARNING });
  assert.equal(verdicts[4], 'ok');
  assert.equal(verdicts[5], 'fail');
});

test('near-repeat guard resets on a file change, so test-edit-test cycles are fine', () => {
  const g = new NearRepeatGuard();
  for (let i = 0; i < 10; i++) {
    assert.equal(g.record('npm test 2>&1 | Select-Object -Last 20', `fail ${i}`), 'ok');
    g.reset();
  }
});

test('same-output guard: different commands that keep printing nothing', () => {
  const g = new NearRepeatGuard();
  const out = '(no output)\nexit code 0';
  const verdicts = Array.from({ length: 8 }, (_, i) => g.record(`probe-${i}`, out));
  assert.deepEqual(verdicts[3], { warn: SAME_OUTPUT_WARNING });
  assert.equal(verdicts[6], 'ok');
  assert.equal(verdicts[7], 'fail');
  assert.equal(new NearRepeatGuard().record('a', out), 'ok');
});

test('progress guard: a reworded command is not progress', () => {
  const g = new ProgressGuard();
  assert.equal(g.noteShell(VARIANTS[0]!), true);
  for (const v of VARIANTS.slice(1)) assert.equal(g.noteShell(v), false, v);
});
