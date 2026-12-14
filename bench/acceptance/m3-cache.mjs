/**
 * Cross-step prefix reuse and lane interference (AiAgentGuide/TaskPlans/M3.md T3.4).
 * Usage: node bench/acceptance/m3-cache.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { analyze, BENCH, prepareFixture, RESULTS, ROOT, stamp, startProxy, TINYLOOP } from '../lib/common.mjs';

const id = stamp();
const out = path.join(RESULTS, `m3-cache-${id}`);
fs.mkdirSync(out, { recursive: true });
const lines = [`# Cache reuse across steps and lanes (${id})`, ''];

// Cross-step: "Reply with OK" (prefix baseline), then a 3-step plan, one proxy log.
const fx = prepareFixture('long-run', 'plan-10.yaml');
const plan = parse(fs.readFileSync(fx.planFile, 'utf8'));
plan.plan = 'cache-3';
plan.steps = plan.steps.slice(0, 3);
fs.writeFileSync(fx.planFile, stringify(plan));
const proxy = await startProxy(path.join(out, 'proxy-steps'));
const cfg = path.join(fx.dir, 'tinyloop.config.yaml');
fs.writeFileSync(cfg, `baseUrl: ${proxy.baseUrl}\n`);
const ok = prepareFixture('ok');
spawnSync(process.execPath, [TINYLOOP, 'step', ok.planFile, 's1', '--config', cfg], { cwd: ok.dir, stdio: 'ignore' });
const r = spawnSync(process.execPath, [TINYLOOP, 'run', fx.planFile, '--config', cfg], { cwd: fx.dir, stdio: ['ignore', 'inherit', 'inherit'] });
await proxy.stop();
const a = analyze(proxy.logDir);
const chat = (a?.requests ?? []).filter((x) => x.isChatRequest);
const starts = chat.filter((x) => x.prefix === 'baseline' || String(x.prefix).startsWith('DIVERGED'));
const prefixTokens = (starts[0]?.promptTokens ?? 0) - 20;
lines.push('## Across steps', '', `Plan exit ${r.status}. First request of each conversation (the first is "Reply with OK"; prefix ≈ ${prefixTokens} tokens):`, '', '| Request | Prompt | Cached | TTFB ms |', '|---|---|---|---|');
for (const x of starts) lines.push(`| #${x.seq} | ${x.promptTokens} | ${x.cachedTokens} | ${x.firstByteMs} |`);
const reused = starts.slice(1).every((x) => (x.cachedTokens ?? 0) >= prefixTokens);
lines.push('', `${reused ? 'PASS' : 'FAIL'}: every new conversation reused the frozen prefix from cache.`, '');

// Lanes: reuse the probe's lane test through a proxy.
const proxy2 = await startProxy(path.join(out, 'proxy-lanes'));
const lanes = spawnSync(process.execPath, [path.join(BENCH, 'probe', 'probe.mjs'), 'lanes'], { env: { ...process.env, PROBE_BASE: proxy2.baseUrl }, encoding: 'utf8' });
await proxy2.stop();
lines.push('## Lane interference', '', '```', lanes.stdout.trim(), '```', '', 'Rule for side requests: write it here from the numbers above (and in plan §3.2 rule 5 if it changes).', '');
fs.writeFileSync(path.join(RESULTS, `m3-cache-${id}.md`), lines.join('\n'));
console.log(lines.join('\n'));
console.log(`report: bench/results/m3-cache-${id}.md (${path.relative(ROOT, out)})`);
