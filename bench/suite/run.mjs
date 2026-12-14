/**
 * Benchmark suite runner (plan §7.3, AiAgentGuide/TaskPlans/M3.md T3.3; also T0.5's baseline).
 * Every run gets a fresh fixture copy and its own proxy log; usage comes from the
 * proxy, so all harnesses are measured the same way. Runs are strictly sequential.
 *
 * Usage:
 *   node bench/suite/run.mjs [--harness tinyloop,pi,dsh] [--tasks all|ok,ts-fix-test,...]
 *                            [--runs 3] [--out suite-<date>] [--config extra.yaml]
 * Then: node bench/suite/report.mjs bench/results/<out>
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { analyze, FIXTURES, prepareFixture, proxyTotals, RESULTS, stamp, startProxy, TINYLOOP } from '../lib/common.mjs';

const { values } = parseArgs({
  options: {
    harness: { type: 'string', default: 'tinyloop' },
    tasks: { type: 'string', default: 'all' },
    runs: { type: 'string', default: '3' },
    out: { type: 'string', default: `suite-${new Date().toISOString().slice(0, 10)}` },
    config: { type: 'string' },
    'step-timeout': { type: 'string', default: '1800' },
  },
});
const harnesses = values.harness.split(',').map((h) => h.trim()).filter(Boolean);
const allTasks = fs.readdirSync(FIXTURES).filter((n) => fs.existsSync(path.join(FIXTURES, n, 'plan.yaml'))).sort();
const tasks = values.tasks === 'all' ? allTasks.filter((t) => t !== 'ok') : values.tasks.split(',').map((t) => t.trim());
for (const t of tasks) if (!allTasks.includes(t)) throw new Error(`unknown task ${t}`);
const runs = Number(values.runs);
const outDir = path.join(RESULTS, values.out);
fs.mkdirSync(outDir, { recursive: true });
const runsFile = path.join(outDir, 'runs.jsonl');
const extra = values.config ? parse(fs.readFileSync(values.config, 'utf8')) ?? {} : {};
const backendName = { tinyloop: 'builtin', pi: 'pi', dsh: 'dsh' };

console.log(`suite: ${harnesses.join(', ')} × ${tasks.length} tasks × ${runs} runs -> ${outDir}`);
let n = 0;
for (let round = 1; round <= runs; round++) {
  for (const [ti, task] of tasks.entries()) {
    const shift = (round + ti) % harnesses.length;
    const order = [...harnesses.slice(shift), ...harnesses.slice(0, shift)];
    for (const harness of order) {
      n++;
      const fx = prepareFixture(task);
      const proxy = await startProxy(path.join(fx.dir, 'proxy'));
      const cfg = path.join(fx.dir, 'tinyloop.config.yaml');
      fs.writeFileSync(cfg, Object.entries({ ...extra, baseUrl: proxy.baseUrl }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n');
      const started = Date.now();
      const r = spawnSync(process.execPath, [TINYLOOP, 'step', fx.planFile, 's1', '--backend', backendName[harness] ?? harness, '--config', cfg], {
        cwd: fx.dir,
        encoding: 'utf8',
        timeout: Number(values['step-timeout']) * 1000,
        windowsHide: true,
      });
      const wallS = (Date.now() - started) / 1000;
      await proxy.stop();
      const runDirs = path.join(fx.repo, '.tinyloop', 'runs');
      const runDir = fs.existsSync(runDirs) ? path.join(runDirs, fs.readdirSync(runDirs).sort().pop()) : null;
      const status = runDir && fs.existsSync(path.join(runDir, 'status.jsonl')) ? JSON.parse(fs.readFileSync(path.join(runDir, 'status.jsonl'), 'utf8').trim().split('\n').pop()) : null;
      const totals = proxyTotals(proxy.logDir);
      const a = analyze(proxy.logDir);
      const rec = {
        harness, task, round, solved: status?.result === 'ok', result: status?.result ?? `exit ${r.status}`,
        repairs: status?.repairs ?? 0, wallS, ...totals,
        // First request's prompt tokens: the startup cost (system prompt + tools + the step's first message).
        startup: a?.requests?.find((x) => x.isChatRequest)?.promptTokens ?? null,
        prefixHashes: a?.prefixHashes?.length ?? null, chainStable: a?.chainStable ?? null,
        exitCode: r.status, dir: fx.dir, stderrTail: (r.stderr ?? '').split('\n').slice(-5).join('\n'),
      };
      fs.appendFileSync(runsFile, JSON.stringify(rec) + '\n');
      console.log(`[${n}] ${harness.padEnd(8)} ${task.padEnd(22)} r${round} ${rec.result.padEnd(16)} calls ${totals.calls} prompt ${totals.prompt} cached ${totals.cached} out ${totals.completion} ${Math.round(wallS)} s`);
    }
  }
}
console.log(`done: ${runsFile}\nnext: node bench/suite/report.mjs ${path.relative(process.cwd(), outDir)}`);
