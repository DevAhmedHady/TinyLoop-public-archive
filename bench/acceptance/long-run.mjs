/**
 * Unattended plan run on the long-run fixture (T2.7 with 10 steps, T4.5 with 50).
 * Usage: node bench/acceptance/long-run.mjs <10|50> [--backend builtin]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { analyze, countProcesses, prepareFixture, proxyTotals, RESULTS, ROOT, stamp, startProxy, TINYLOOP, win } from '../lib/common.mjs';

const n = process.argv[2] ?? '10';
const backend = process.argv.includes('--backend') ? process.argv[process.argv.indexOf('--backend') + 1] : 'builtin';
const id = stamp();
const out = path.join(RESULTS, `long-run-${n}-${id}`);
fs.mkdirSync(out, { recursive: true });
const fx = prepareFixture('long-run', `plan-${n}.yaml`);
const proxy = await startProxy(path.join(out, 'proxy'));
const cfg = path.join(fx.dir, 'tinyloop.config.yaml');
fs.writeFileSync(cfg, `baseUrl: ${proxy.baseUrl}\n`);
const procs = win ? ['node.exe', 'powershell.exe'] : ['node -e', 'bash -c'];
const before = Object.fromEntries(procs.map((p) => [p, countProcesses(p)]));
const started = Date.now();
console.log(`running ${fx.planFile} (${backend}); proxy log ${proxy.logDir}`);
const r = spawnSync(process.execPath, [TINYLOOP, 'run', fx.planFile, '--config', cfg, '--backend', backend], { cwd: fx.dir, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
const wall = (Date.now() - started) / 1000;
await proxy.stop();
await new Promise((res) => setTimeout(res, 2000));
const after = Object.fromEntries(procs.map((p) => [p, countProcesses(p)]));
const runs = path.join(fx.repo, '.tinyloop', 'runs');
const runDir = path.join(runs, fs.readdirSync(runs).sort().pop());
fs.cpSync(runDir, path.join(out, 'run'), { recursive: true });
const records = fs.readFileSync(path.join(runDir, 'status.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const a = analyze(proxy.logDir);
const t = proxyTotals(proxy.logDir);
const ok = records.filter((x) => x.result === 'ok').length;
const overBudget = records.filter((x) => x.result === 'budget_exceeded').length;
const lines = [
  `# Long run, ${n} steps (${id})`, '',
  `Exit code ${r.status} · ${ok} of ${records.length} steps ok · ${Math.round(wall)} s wall`,
  `Prompt ${t.prompt} (cached ${t.cached}) · output ${t.completion} · ${t.calls} model calls · summed TTFB ${(t.ttfbMs / 1000).toFixed(1)} s`,
  `Prefix hashes seen: ${a?.prefixHashes.length} (must be 1) · steps over budget: ${overBudget}`,
  `Processes before/after: ${JSON.stringify(before)} / ${JSON.stringify(after)}`, '',
  '| Step | Result | Turns | Repairs | Prompt | Cached | Seconds | Error |', '|---|---|---|---|---|---|---|---|',
  ...records.map((x) => `| ${x.step} ${x.title} | ${x.result} | ${x.turns} | ${x.repairs} | ${x.prompt_tokens} | ${x.cached_tokens} | ${Math.round(x.seconds)} | ${(x.error ?? '').slice(0, 80)} |`), '',
  `STATUS.md and transcripts: ${path.relative(ROOT, path.join(out, 'run'))}. Fixture copy: ${fx.dir}`, '',
];
fs.writeFileSync(path.join(RESULTS, `long-run-${n}-${id}.md`), lines.join('\n'));
console.log(lines.slice(0, 6).join('\n'));
console.log(`report: bench/results/long-run-${n}-${id}.md`);
process.exit(r.status === 0 && a?.prefixHashes.length === 1 ? 0 : 1);
