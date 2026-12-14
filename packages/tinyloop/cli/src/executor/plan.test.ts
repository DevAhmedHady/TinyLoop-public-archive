import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitRepo } from '../test/helpers.js';
import fs from 'node:fs';
import { AGENTS_MD_CAP, buildFirstMessage, NOTES_CAP, readAgentsMd } from './first-message.js';
import { matchesGlob } from './glob-match.js';
import { parsePlan } from './plan.js';

const repo = gitRepo({ 'src/Domain/Patient.cs': 'class Patient {}\n' });
const file = `${repo}/plan.yaml`;

const EXAMPLE = `plan: add-audit-log
repo: .
defaults:
  max_turns: 25
  token_budget: 24000
  repair_attempts: 2
  on_fail: stop
steps:
  - id: s01
    title: Add AuditEntry entity
    instructions: |
      Create src/Domain/AuditEntry.cs with properties Id (Guid), At (DateTimeOffset),
      Actor (string), Action (string). Follow the style of src/Domain/Patient.cs.
    read_first: [src/Domain/Patient.cs]
    allowed_paths: ["src/Domain/**"]
    verify:
      - dotnet build src/Domain --nologo -v q
  - id: s02
    title: Register DbSet
    depends_on: [s01]
    instructions: Add DbSet<AuditEntry> AuditEntries to AppDbContext.
    allowed_paths: ["src/Infrastructure/AppDbContext.cs"]
    verify:
      - dotnet build --nologo -v q
`;

test('the plan §6.2 example parses', () => {
  const r = parsePlan(EXAMPLE, file);
  assert.deepEqual(r.issues, []);
  assert.equal(r.plan?.steps.length, 2);
  assert.equal(r.plan?.steps[1]?.max_turns, 25);
  assert.equal(r.plan?.repo, repo);
});

test('each rule reports a precise error', () => {
  const bad = (text: string, pattern: RegExp): void => {
    const r = parsePlan(text, file);
    assert.equal(r.plan, null, text);
    assert.ok(r.issues.some((i) => i.level === 'error' && pattern.test(`${i.where}: ${i.message}`)), `${pattern} in ${JSON.stringify(r.issues)}`);
  };
  bad(EXAMPLE.replace('plan: add-audit-log', 'plan: Add Audit'), /^plan: must be lowercase/);
  bad(EXAMPLE.replace('    verify:\n      - dotnet build --nologo -v q\n', '    verify: []\n'), /steps\[1\]\.verify: needs at least one entry/);
  bad(EXAMPLE.replace('depends_on: [s01]', 'depends_on: [s09]'), /"s09" is not an earlier step/);
  bad(EXAMPLE.replace('id: s02', 'id: s01'), /duplicate step id/);
  bad(EXAMPLE.replace('  on_fail: stop', '  on_fail: retry'), /defaults\.on_fail: must be stop or skip/);
  bad(EXAMPLE.replace('repo: .', 'repo: ./nowhere'), /^repo: not a git repository/);
  bad(EXAMPLE + 'extra: 1\n', /unknown key "extra"/);
  bad(EXAMPLE.replace('    title: Register DbSet\n', '    titel: Register DbSet\n'), /unknown key "titel"/);
  bad('steps: [', /yaml/);
  const r = parsePlan(EXAMPLE.replace('allowed_paths: ["src/Infrastructure/AppDbContext.cs"]', 'allowed_paths: []'), file);
  const issue = r.issues.find((i) => i.where === 'steps[1].allowed_paths');
  assert.ok(issue?.line && issue.line > 20, 'errors carry a line number');
});

test('vague instructions and missing read_first are warnings, not errors', () => {
  const r = parsePlan(EXAMPLE.replace('Add DbSet<AuditEntry>', 'Investigate and add DbSet<AuditEntry>').replace('src/Domain/Patient.cs]', 'src/Nope.cs]'), file);
  assert.ok(r.plan);
  assert.equal(r.issues.filter((i) => i.level === 'warning').length, 2);
});

test('glob matching', () => {
  const cases: [string, string, boolean][] = [
    ['src/Domain/A.cs', 'src/Domain/**', true],
    ['src/Domain/x/A.cs', 'src/Domain/**', true],
    ['src/Other/A.cs', 'src/Domain/**', false],
    ['src/a.ts', 'src/*.ts', true],
    ['src/x/a.ts', 'src/*.ts', false],
    ['src/x/a.ts', 'src/**/*.ts', true],
    ['src/a.ts', 'src/**/*.ts', true],
    ['a.ts', '**/*.ts', true],
    ['deep/er/a.ts', '**/*.ts', true],
    ['a.tsx', '**/*.ts', false],
    ['src/AppDbContext.cs', 'src/AppDbContext.cs', true],
    ['src/a1.ts', 'src/a?.ts', true],
    ['src/a12.ts', 'src/a?.ts', false],
    ['src/a.ts', 'src/*.{ts,js}', true],
    ['src/a.js', 'src/*.{ts,js}', true],
    ['src/a.cs', 'src/*.{ts,js}', false],
    ['tests/x/y.cs', 'tests/', true],
    ['./src/a.ts', 'src/*.ts', true],
    ['src\\a.ts', 'src/*.ts', true],
    ['file(1).txt', 'file(1).txt', true],
  ];
  for (const [p, g, want] of cases) assert.equal(matchesGlob(p, g, false), want, `${p} vs ${g}`);
  assert.equal(matchesGlob('SRC/A.ts', 'src/*.ts', true), true);
});

test('first message is deterministic and caps notes', () => {
  const plan = parsePlan(EXAMPLE, file).plan!;
  const step = plan.steps[1]!;
  const notes = [{ id: 's01', text: 'Created AuditEntry. '.repeat(60) }];
  const a = buildFirstMessage(step, 'C:\\w', notes);
  const b = buildFirstMessage(step, 'C:\\w', notes);
  assert.equal(a, b);
  const notesPart = a.split('Notes from earlier steps:\n')[1]!;
  assert.ok(notesPart.length <= NOTES_CAP + 1);
  assert.ok(notesPart.endsWith('[…]'));
  assert.equal(
    buildFirstMessage(plan.steps[0]!, '/w', []),
    `# Task: Add AuditEntry entity

Create src/Domain/AuditEntry.cs with properties Id (Guid), At (DateTimeOffset),
Actor (string), Action (string). Follow the style of src/Domain/Patient.cs.

Working directory: /w

Read these files first:
- src/Domain/Patient.cs

Only change files matching:
- src/Domain/**

When you finish, the harness will run:
- dotnet build src/Domain --nologo -v q`,
  );
});

test('AGENTS.md is opt-in, capped and appended after the task', () => {
  const dir = gitRepo({ 'AGENTS.md': 'Use tabs.\n' + 'x'.repeat(3000) });
  const text = readAgentsMd(dir)!;
  assert.match(text, /first 2000 of/);
  assert.ok(text.length < AGENTS_MD_CAP + 200);
  const plan = parsePlan(EXAMPLE, file).plan!;
  assert.ok(buildFirstMessage(plan.steps[0]!, '/w', [], text).endsWith(text.slice(-50)));
  assert.equal(readAgentsMd(gitRepo({ 'x.txt': '' })), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
