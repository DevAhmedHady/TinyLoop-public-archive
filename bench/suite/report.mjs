/**
 * Suite report (plan §7.3 metrics and acceptance against pi).
 * Usage: node bench/suite/report.mjs bench/results/<out>  -> writes <out>/REPORT.md
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] ?? '');
const file = path.join(dir, 'runs.jsonl');
if (!fs.existsSync(file)) {
  console.error('usage: node bench/suite/report.mjs bench/results/<out>');
  process.exit(2);
}
const runs = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const by = (k) => runs.reduce((m, r) => m.set(r[k], [...(m.get(r[k]) ?? []), r]), new Map());
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fmt = (x, d = 0) => (x === null || Number.isNaN(x) ? '-' : x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));

const summary = new Map();
for (const [h, rs] of by('harness')) {
  const solved = rs.filter((r) => r.solved);
  summary.set(h, {
    runs: rs.length,
    solvedRate: solved.length / rs.length,
    promptPerSolved: solved.length ? rs.reduce((a, r) => a + r.prompt, 0) / solved.length : null,
    uncachedPerSolved: solved.length ? rs.reduce((a, r) => a + (r.prompt - r.cached), 0) / solved.length : null,
    outputPerSolved: solved.length ? rs.reduce((a, r) => a + r.completion, 0) / solved.length : null,
    callsPerTask: avg(rs.map((r) => r.calls)),
    wallPerTask: avg(rs.map((r) => r.wallS)),
    prefillPerTask: avg(rs.map((r) => r.ttfbMs / 1000)),
    startup: avg(rs.filter((r) => r.startup).map((r) => r.startup)),
    unstable: rs.filter((r) => r.prefixHashes !== null && r.prefixHashes > 1).length,
  });
}

const out = [`# Suite report: ${path.basename(dir)}`, '', `${runs.length} runs. Generated ${new Date().toISOString()}.`, '', '## Per harness', '',
  '| Harness | Runs | Solved | Prompt tokens / solved | Uncached / solved | Output / solved | Calls / task | Wall s / task | Prefill s / task (TTFB) | Startup tokens | Runs with >1 prefix |',
  '|---|---|---|---|---|---|---|---|---|---|---|'];
for (const [h, s] of summary) {
  out.push(`| ${h} | ${s.runs} | ${fmt(s.solvedRate * 100, 0)}% | ${fmt(s.promptPerSolved)} | ${fmt(s.uncachedPerSolved)} | ${fmt(s.outputPerSolved)} | ${fmt(s.callsPerTask, 1)} | ${fmt(s.wallPerTask, 1)} | ${fmt(s.prefillPerTask, 1)} | ${fmt(s.startup)} | ${s.unstable} |`);
}

const tl = summary.get('tinyloop');
const pi = summary.get('pi');
out.push('', '## Acceptance against pi (plan §7.3)', '');
if (tl && pi) {
  const lines = [
    ['Solved rate not lower than pi', tl.solvedRate >= pi.solvedRate, `${fmt(tl.solvedRate * 100)}% vs ${fmt(pi.solvedRate * 100)}%`],
    ['Prompt tokens per solved task at most 110% of pi', tl.promptPerSolved !== null && pi.promptPerSolved !== null && tl.promptPerSolved <= 1.1 * pi.promptPerSolved, `${fmt(tl.promptPerSolved)} vs ${fmt(pi.promptPerSolved)}`],
    ['Wall time not higher than pi', tl.wallPerTask <= pi.wallPerTask, `${fmt(tl.wallPerTask, 1)} s vs ${fmt(pi.wallPerTask, 1)} s`],
  ];
  for (const [name, ok, detail] of lines) out.push(`- ${ok ? 'PASS' : 'FAIL'}: ${name} (${detail})`);
} else out.push('Needs both tinyloop and pi runs.');

out.push('', '## Per task', '', '| Task | Harness | Solved | Results | Prompt (avg) | Cached (avg) | Calls (avg) | Wall s (avg) |', '|---|---|---|---|---|---|---|---|');
for (const [task, rs] of [...by('task')].sort()) {
  for (const [h, hs] of [...rs.reduce((m, r) => m.set(r.harness, [...(m.get(r.harness) ?? []), r]), new Map())]) {
    out.push(`| ${task} | ${h} | ${hs.filter((r) => r.solved).length}/${hs.length} | ${[...new Set(hs.map((r) => r.result))].join(', ')} | ${fmt(avg(hs.map((r) => r.prompt)))} | ${fmt(avg(hs.map((r) => r.cached)))} | ${fmt(avg(hs.map((r) => r.calls)), 1)} | ${fmt(avg(hs.map((r) => r.wallS)), 1)} |`);
  }
}
out.push('', 'Raw data: `runs.jsonl` (one record per run, with the temp folder holding its proxy log and transcripts).', '');
fs.writeFileSync(path.join(dir, 'REPORT.md'), out.join('\n'));
console.log(out.join('\n'));
