/**
 * Shared helpers for the bench scripts (bench/README.md, "Shared helpers"):
 * fixture copies, one logging proxy per run, usage totals from a proxy log,
 * the prefix analysis as data, and process counts for orphan checks.
 * Every script reaches NINFER_URL (default http://127.0.0.1:8080) only through
 * its own proxy. Nothing here restarts or reconfigures the server.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const win = process.platform === 'win32';
export const BENCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.dirname(BENCH);
export const FIXTURES = path.join(BENCH, 'fixtures');
export const RESULTS = path.join(BENCH, 'results');
/** The TinyLoop CLI package (packages/tinyloop/cli); build it with `pnpm tl:build`. */
export const CLI = path.join(ROOT, 'packages', 'tinyloop', 'cli');
export const TINYLOOP = path.join(CLI, 'lib', 'main.js');
fs.mkdirSync(RESULTS, { recursive: true });

/** Filesystem-safe UTC timestamp, e.g. 2026-12-14T13-05-09. */
export const stamp = () => new Date().toISOString().slice(0, 19).replace(/:/g, '-');

export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

/**
 * Copy fixture `name` to a fresh temp folder: `<dir>/repo` (seed/ as a new git
 * repository with one commit) and `<dir>/<planName>` (the plan, `repo: ./repo`).
 */
export function prepareFixture(name, planName = 'plan.yaml') {
  const src = path.join(FIXTURES, name);
  if (!fs.existsSync(path.join(src, planName))) throw new Error(`no fixture plan ${name}/${planName}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tl-${name}-`));
  const repo = path.join(dir, 'repo');
  fs.cpSync(path.join(src, 'seed'), repo, { recursive: true });
  git(['init', '-q', '-b', 'main'], repo);
  for (const [k, v] of [['user.email', 'fixture@localhost'], ['user.name', 'fixture'], ['core.autocrlf', 'false'], ['core.longpaths', 'true']]) git(['config', k, v], repo);
  git(['add', '-A'], repo);
  git(['commit', '-q', '-m', 'seed'], repo);
  const planFile = path.join(dir, planName);
  fs.copyFileSync(path.join(src, planName), planFile);
  return { dir, repo, planFile };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Start bench/proxy/proxy.mjs on a free port, logging to `logDir`. */
export async function startProxy(logDir) {
  const target = new URL(process.env.NINFER_URL ?? 'http://127.0.0.1:8080');
  const port = await freePort();
  fs.mkdirSync(logDir, { recursive: true });
  const child = spawn(process.execPath, [path.join(BENCH, 'proxy', 'proxy.mjs')], {
    env: { ...process.env, PROXY_PORT: String(port), PROXY_LOG_DIR: logDir, PROXY_TARGET_HOST: target.hostname, PROXY_TARGET_PORT: target.port || '80' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const log = fs.createWriteStream(path.join(logDir, 'proxy.log'));
  child.stderr.pipe(log, { end: false });
  await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('proxy did not start within 10 s')), 10_000);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`proxy exited with ${code}`)); });
    child.stdout.on('data', (c) => {
      buf += c;
      if (buf.includes('proxy: ')) { clearTimeout(timer); resolve(); }
    });
  });
  child.removeAllListeners('exit');
  child.stdout.pipe(log, { end: false });
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    logDir,
    async stop() {
      if (child.exitCode !== null) return;
      await new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill();
      });
      log.end();
    },
  };
}

/** Totals over one proxy log. `ttfbMs` sums time to the first generated token (first byte for JSON responses). */
export function proxyTotals(logDir) {
  const t = { calls: 0, prompt: 0, cached: 0, completion: 0, ttfbMs: 0 };
  for (const r of readJsonl(path.join(logDir, 'usage.jsonl'))) {
    if (!r.usage) continue;
    t.calls++;
    t.prompt += r.usage.prompt_tokens ?? 0;
    t.cached += r.usage.prompt_tokens_details?.cached_tokens ?? r.usage.cached_tokens ?? 0;
    t.completion += r.usage.completion_tokens ?? 0;
    t.ttfbMs += r.firstTokenMs ?? r.firstByteMs ?? 0;
  }
  return t;
}

/** Run bench/proxy/analyze.mjs on a proxy log and return its JSON report, or null when there is nothing to analyze. */
export function analyze(logDir) {
  const out = path.join(logDir, 'analysis.json');
  const r = spawnSync(process.execPath, [path.join(BENCH, 'proxy', 'analyze.mjs'), logDir, '--out', out], { encoding: 'utf8', windowsHide: true });
  if (r.status === 2 || !fs.existsSync(out)) return null;
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

/** Count running processes: by image name on Windows (`node.exe`), by command-line prefix elsewhere (`node -e`). */
export function countProcesses(name) {
  if (win) {
    const r = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
    return (r.stdout ?? '').split('\n').filter((l) => l.toLowerCase().startsWith(`"${name.toLowerCase()}"`)).length;
  }
  const r = spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8' });
  return (r.stdout ?? '').split('\n').filter((l) => l.trim().startsWith(name)).length;
}
