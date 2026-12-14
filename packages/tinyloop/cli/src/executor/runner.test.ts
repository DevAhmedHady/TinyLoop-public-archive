import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BuiltinBackend } from '../backends/builtin.js';
import { startFakeServer, type ScriptedTurn } from '../test/fake-server.js';
import { gitOut, gitRepo, testConfig } from '../test/helpers.js';
import { parsePlan } from './plan.js';
import { EXIT_INFRA, EXIT_OK, EXIT_STEP_FAILED, runPlan } from './runner.js';
import { readStatus } from './status.js';

const has = (word: string): string => `node -e "process.exit(require('fs').readFileSync('a.txt','utf8').includes('${word}')?0:1)"`;

function planText(onFail = 'stop', repairs = 1): string {
  return `plan: demo
repo: .
defaults:
  repair_attempts: ${repairs}
  on_fail: ${onFail}
  max_turns: 6
steps:
  - id: s1
    title: Change one to two
    instructions: In a.txt replace one with two.
    allowed_paths: [a.txt]
    verify: ["${has('two').replace(/"/g, '\\"')}"]
  - id: s2
    title: Add three
    depends_on: [s1]
    instructions: Append three to a.txt.
    allowed_paths: [a.txt]
    verify: ["${has('three').replace(/"/g, '\\"')}"]
  - id: s3
    title: Touch only a.txt
    instructions: Add four to a.txt.
    allowed_paths: [a.txt]
    verify: ["${has('four').replace(/"/g, '\\"')}"]
`;
}

/** Responds by step title and by what the conversation already contains. */
function responder(body: string): ScriptedTurn {
  const req = JSON.parse(body) as { messages: { role: string; content: string | null }[] };
  const msgs = req.messages;
  const first = msgs[1]?.content ?? '';
  const last = msgs[msgs.length - 1]!;
  const edit = (o: string, n: string): ScriptedTurn => ({ toolCalls: [{ name: 'edit', arguments: JSON.stringify({ path: 'a.txt', old_string: o, new_string: n }) }] });
  if (first.includes('Change one to two')) return last.role === 'tool' ? { content: 'Replaced one with two.' } : edit('one', 'two');
  if (first.includes('Add three')) {
    if (last.role === 'user' && last.content?.startsWith('# Task')) return { content: 'Done (but nothing changed).' };
    if (last.role === 'user' && last.content?.startsWith('Verification failed')) return edit('two', 'two\nthree');
    return { content: 'Added three.' };
  }
  if (first.includes('Touch only a.txt')) {
    if (last.role === 'tool') return { content: 'Wrote b.txt.' };
    return { toolCalls: [{ name: 'write', arguments: JSON.stringify({ path: 'b.txt', content: 'four\n' }) }] };
  }
  return { content: 'unexpected' };
}

test('runs, repairs, rejects out-of-scope edits, resumes and escalates', async () => {
  const srv = await startFakeServer((body) => responder(body));
  const repo = gitRepo({ 'a.txt': 'one\n' });
  const planFile = path.join(repo, 'plan.yaml');
  fs.writeFileSync(planFile, planText('stop', 1));
  gitOut(repo, 'add', '-A');
  gitOut(repo, 'commit', '-q', '-m', 'plan');
  const config = testConfig({ baseUrl: srv.url });
  const plan = parsePlan(fs.readFileSync(planFile, 'utf8'), planFile).plan!;
  const logs: string[] = [];
  const opts = { plan, config, backend: new BuiltinBackend(config), log: (l: string) => logs.push(l) };
  try {
    const r1 = await runPlan(opts);
    assert.equal(r1.exitCode, EXIT_STEP_FAILED, logs.join('\n'));
    const recs = readStatus(r1.runDir);
    assert.deepEqual(recs.map((r) => [r.step, r.result]), [['s1', 'ok'], ['s2', 'ok'], ['s3', 'scope_violation']]);
    assert.equal(recs[1]?.repairs, 1);
    assert.deepEqual(recs[2]?.outside_paths, ['b.txt']);
    assert.ok(recs[2]?.failed_patch && fs.readFileSync(recs[2].failed_patch, 'utf8').includes('b.txt'));
    const wt = r1.worktree;
    assert.equal(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'two\nthree\n');
    assert.equal(fs.existsSync(path.join(wt, 'b.txt')), false, 'failed step was reset');
    const log = gitOut(wt, 'log', '--format=%s', '-3');
    assert.match(log, /tinyloop\(demo\): s2 Add three\ntinyloop\(demo\): s1 Change one to two/);
    assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n', 'main working tree untouched');
    const md = fs.readFileSync(path.join(r1.runDir, 'STATUS.md'), 'utf8');
    assert.match(md, /## Needs attention/);
    assert.match(md, /Files outside allowed_paths: b\.txt/);
    assert.match(gitOut(repo, 'status', '--porcelain'), /^$/, '.tinyloop is excluded from git');

    const r2 = await runPlan({ ...opts, now: () => new Date(Date.now() + 2000) });
    assert.equal(r2.exitCode, EXIT_STEP_FAILED);
    assert.deepEqual(readStatus(r2.runDir).map((r) => [r.step, r.result]), [['s3', 'scope_violation']], 'ok steps are skipped on resume');

    const r3 = await runPlan({ ...opts, now: () => new Date(Date.now() + 4000) });
    assert.deepEqual(readStatus(r3.runDir).map((r) => [r.step, r.result]), [['s3', 'needs_claude']]);
    assert.equal(r3.exitCode, EXIT_STEP_FAILED);

    const r4 = await runPlan({ ...opts, only: 's1', now: () => new Date(Date.now() + 6000) });
    assert.equal(r4.exitCode, EXIT_OK, 'step mode re-runs a single step');
  } finally {
    await srv.close();
  }
});

test('refuses a dirty repository', async () => {
  const repo = gitRepo({ 'a.txt': 'one\n' });
  const planFile = path.join(repo, 'plan.yaml');
  fs.writeFileSync(planFile, planText());
  const plan = parsePlan(fs.readFileSync(planFile, 'utf8'), planFile).plan!;
  const config = testConfig();
  const r = await runPlan({ plan, config, backend: new BuiltinBackend(config), log: () => {} });
  assert.equal(r.exitCode, EXIT_INFRA);
});

test('on_fail skip continues and dependants are skipped', async () => {
  const srv = await startFakeServer(() => ({ content: 'I did nothing.' }));
  const repo = gitRepo({ 'a.txt': 'one\n' });
  const planFile = path.join(repo, '.tinyloop-plan.yaml');
  fs.writeFileSync(planFile, planText('skip', 0));
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.tinyloop-plan.yaml\n');
  const config = testConfig({ baseUrl: srv.url });
  const plan = parsePlan(fs.readFileSync(planFile, 'utf8'), planFile).plan!;
  try {
    const r = await runPlan({ plan, config, backend: new BuiltinBackend(config), log: () => {} });
    assert.equal(r.exitCode, EXIT_STEP_FAILED);
    assert.deepEqual(readStatus(r.runDir).map((x) => [x.step, x.result]), [['s1', 'verify_failed'], ['s2', 'skipped_dependency'], ['s3', 'verify_failed']]);
  } finally {
    await srv.close();
  }
});
