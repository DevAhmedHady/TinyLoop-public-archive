/**
 * M1 acceptance (plan §7.3 rows 1–4, AiAgentGuide/TaskPlans/M1.md T1.8).
 * Runs against the live server through the proxy; never restarts it.
 *
 * Usage: pnpm tl:build && node bench/acceptance/m1.mjs
 * Writes bench/results/m1-acceptance-<stamp>.md and the measured block of PROMPT.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyze, CLI, prepareFixture, proxyTotals, readJsonl, RESULTS, ROOT, stamp, startProxy } from '../lib/common.mjs';

const lib = (p) => import(new URL(`../../packages/tinyloop/cli/lib/${p}`, import.meta.url));
const { loadConfig } = await lib('config.js');
const { createSession, runTurns } = await lib('loop.js');
const { PREFIX } = await lib('prefix.js');

const id = stamp();
const out = path.join(RESULTS, `m1-${id}`);
fs.mkdirSync(out, { recursive: true });
const base = loadConfig(undefined, ROOT);
const limits = { maxTurns: 12, tokenBudget: 100_000, wallClockS: 900 };
const lines = [`# M1 acceptance ${id}`, '', `Prefix ${PREFIX.sha256}`, ''];
const verdicts = [];
const check = (name, ok, detail) => {
  verdicts.push(ok);
  lines.push(`- ${ok ? 'PASS' : 'FAIL'}: ${name} (${detail})`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
};

// 1–2. Startup and "OK" cost.
{
  const proxy = await startProxy(path.join(out, 'proxy-ok'));
  const fx = prepareFixture('ok');
  const s = createSession({ config: { ...base, baseUrl: proxy.baseUrl }, workdir: fx.repo, runDir: path.join(out, 'ok'), transcriptFile: path.join(out, 'ok', 't.jsonl') });
  await runTurns(s, 'Reply with OK', limits);
  await proxy.stop();
  const u = readJsonl(path.join(proxy.logDir, 'usage.jsonl'))[0]?.usage ?? {};
  const startup = u.prompt_tokens ?? NaN;
  lines.push('## Startup', '', `Reply: ${JSON.stringify(s.finalText)}; prompt_tokens ${startup}, completion_tokens ${u.completion_tokens}.`, '');
  check('startup at most 1,500 tokens', startup <= 1500, `${startup}; target 900`);
  check('"OK" costs at most startup + 30', (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0) <= startup + 30, `total ${(u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0)}`);
  const md = path.join(CLI, 'PROMPT.md');
  const text = fs.readFileSync(md, 'utf8').replace(/<!-- measured -->\n[\s\S]*?\n<!-- \/measured -->/, `<!-- measured -->\n${new Date().toISOString().slice(0, 10)}: "Reply with OK" = ${startup} prompt tokens (NInfer usage, model ${base.model}). Run: bench/results/m1-${id}.\n<!-- /measured -->`);
  fs.writeFileSync(md, text);
}

// 3–4. Twenty scripted user turns with every tool, one conversation.
{
  const proxy = await startProxy(path.join(out, 'proxy-20'));
  const fx = prepareFixture('long-run', 'plan-10.yaml');
  const s = createSession({ config: { ...base, baseUrl: proxy.baseUrl }, workdir: fx.repo, runDir: path.join(out, 'twenty'), transcriptFile: path.join(out, 'twenty', 't.jsonl') });
  const script = [
    'Read src/index.ts and tell me what it exports.',
    'Use glob to list every file under the project.',
    'Use grep to find the word "export" in check.mjs.',
    'Read package.json.',
    'Run `node --version` with the shell tool.',
    'Create src/hello.ts exporting function hello(): string that returns "hi".',
    'Read src/hello.ts back.',
    'Edit src/hello.ts so hello returns "hello".',
    'Use grep to find "hello" in src.',
    'Create test/hello.test.ts with one node:test case checking hello() returns "hello".',
    'Run `npm test` with the shell tool and report the result in one line.',
    'Read specs.json from line 1 to line 20.',
    'What is the signature of clamp in specs.json? Use grep.',
    'Create src/clamp.ts implementing clamp(value, min, max) as specs.json describes.',
    'Add `export { clamp } from \'./clamp.ts\';` to src/index.ts with edit.',
    'Run `node check.mjs clamp` with the shell tool.',
    'If it failed, fix it; otherwise say OK.',
    'Use glob to list files in src.',
    'Run `git status --short` with the shell tool.',
    'Summarise everything you changed in three bullet points.',
  ];
  for (const [i, msg] of script.entries()) {
    await runTurns(s, msg, limits);
    console.log(`turn ${i + 1}: ${s.result}, context ${s.totals.lastContext}`);
    if (s.result !== 'final') break;
  }
  await proxy.stop();
  const a = analyze(proxy.logDir);
  const chat = (a?.requests ?? []).filter((r) => r.isChatRequest);
  lines.push('', '## 20-turn session', '', `${chat.length} requests, ${script.length} user turns, last result ${s.result}.`, '');
  check('one prefix hash and an append-only chain', a?.chainStable === true && a.prefixHashes.length === 1, `chainStable ${a?.chainStable}, ${a?.prefixHashes.length} hash(es)`);
  const later = chat.slice(1).filter((r) => r.promptTokens);
  const worst = later.reduce((m, r) => Math.min(m, (r.cachedTokens ?? 0) / r.promptTokens), 1);
  check('at least 95% of prompt tokens cached from request 2 on', later.length > 0 && worst >= 0.95, `lowest ${(worst * 100).toFixed(1)}% over ${later.length} requests`);
  // First generated token, not first byte: NInfer sends an empty role chunk before prefill (NInferNotes.md).
  const ttft = (r) => r.firstTokenMs ?? r.firstByteMs;
  const small = later.filter((r) => r.promptTokens < 32_000 && ttft(r) !== null);
  const slow = small.filter((r) => ttft(r) >= 1000);
  check('time to first token under 1 s below 32K context', small.length > 0 && slow.length === 0, `${slow.length} of ${small.length} slower; max ${Math.max(...small.map(ttft))} ms`);
  const t = proxyTotals(proxy.logDir);
  lines.push('', `Totals: prompt ${t.prompt}, cached ${t.cached}, output ${t.completion}, summed TTFT ${(t.ttfbMs / 1000).toFixed(1)} s.`);
  lines.push('', 'Cross-check two requests against the server log lines `request: <p> prompt + <n> generated tokens; prefill <s> s`.');
}

lines.push('', `Overall: ${verdicts.every(Boolean) ? 'PASS' : 'FAIL'}. Logs: ${path.relative(ROOT, out)}`, '');
fs.writeFileSync(path.join(RESULTS, `m1-acceptance-${id}.md`), lines.join('\n'));
console.log(`report: bench/results/m1-acceptance-${id}.md`);
process.exit(verdicts.every(Boolean) ? 0 : 1);
