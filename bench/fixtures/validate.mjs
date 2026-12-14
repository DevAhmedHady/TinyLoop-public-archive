/**
 * Fixture check (AiAgentGuide/TaskPlans/M3.md T3.1): for each fixture, verify
 * must FAIL on the seed and PASS after solution.patch is applied.
 *
 * Usage: node bench/fixtures/validate.mjs [name ...] [--skip-dotnet]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const skipDotnet = args.includes('--skip-dotnet');
const only = args.filter((a) => !a.startsWith('--'));
const win = process.platform === 'win32';

export function copyDir(src, dst) {
  fs.cpSync(src, dst, { recursive: true });
}

export function sh(command, cwd) {
  const r = win
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { cwd, encoding: 'utf8', windowsHide: true })
    : spawnSync('bash', ['-c', command], { cwd, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

export function gitInit(dir) {
  for (const a of [['init', '-q'], ['config', 'user.email', 'fixture@localhost'], ['config', 'user.name', 'fixture'], ['config', 'core.autocrlf', 'false'], ['add', '-A'], ['commit', '-q', '-m', 'seed']]) {
    const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  }
}

const names = fs.readdirSync(here).filter((n) => fs.existsSync(path.join(here, n, 'plan.yaml')) && fs.existsSync(path.join(here, n, 'solution.patch')));
const rows = [];
let bad = 0;
for (const name of names) {
  if (only.length && !only.includes(name)) continue;
  if (skipDotnet && name.startsWith('net-')) continue;
  const plan = parse(fs.readFileSync(path.join(here, name, 'plan.yaml'), 'utf8'));
  const verify = plan.steps.flatMap((s) => s.verify);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `fx-${name}-`));
  const repo = path.join(tmp, 'repo');
  copyDir(path.join(here, name, 'seed'), repo);
  gitInit(repo);
  const run = () => verify.every((c) => sh(c, repo).code === 0);
  const before = run();
  const applied = spawnSync('git', ['apply', '--whitespace=nowarn', path.join(here, name, 'solution.patch')], { cwd: repo, encoding: 'utf8' });
  const after = applied.status === 0 && run();
  const ok = !before && after;
  if (!ok) bad++;
  rows.push(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(24)} seed:${before ? 'passes(!)' : 'fails'} solution:${applied.status !== 0 ? `patch failed ${applied.stderr.trim()}` : after ? 'passes' : 'fails(!)'}`);
  console.log(rows[rows.length - 1]);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad === 0 ? `all ${rows.length} fixtures ok` : `${bad} fixture(s) broken`);
process.exit(bad === 0 ? 0 : 1);
