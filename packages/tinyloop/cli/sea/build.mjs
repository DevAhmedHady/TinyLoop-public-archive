/**
 * Builds <repo>/dist/tinyloop-<version>-win-x64.exe: a Node single executable application (no Node
 * install needed on the target machine). Usage: pnpm tl:build:exe  (builds the CLI first).
 *
 * The compiled harness is embedded as SEA assets and unpacked by sea/launcher.cjs on
 * first run. Uses the running Node (`node --build-sea`, Node 25.5+); the exe carries
 * that Node version.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// The exe goes to the repository's dist/ (packages/tinyloop/cli -> three levels up).
const dist = path.resolve(root, '..', '..', '..', 'dist');
const work = path.join(dist, 'sea-work');
const exe = path.join(dist, `tinyloop-${pkg.version}-${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`);

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

// What the harness needs at run time: compiled JS (no tests, no source maps or typings),
// package.json (for --version) and the one dependency, yaml.
const files = [
  'package.json',
  'sea/windows.cjs',
  ...walk(root, 'lib').filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && !f.startsWith('lib/test/')),
  'node_modules/yaml/package.json',
  ...walk(root, 'node_modules/yaml/dist').filter((f) => f.endsWith('.js')),
].sort();

const hash = createHash('sha256');
for (const f of files) hash.update(f).update('\0').update(fs.readFileSync(path.join(root, f)));
const manifest = { version: pkg.version, hash: hash.digest('hex').slice(0, 12), files };

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'manifest.json'), JSON.stringify(manifest));
const assets = { 'manifest.json': path.join(work, 'manifest.json') };
for (const f of files) assets[f] = path.join(root, f);
const config = {
  main: path.join(root, 'sea', 'launcher.cjs'),
  output: exe,
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  useSnapshot: false,
  assets,
};
const configFile = path.join(work, 'sea-config.json');
fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
fs.rmSync(exe, { force: true });
const r = spawnSync(process.execPath, ['--build-sea', configFile], { cwd: root, stdio: 'inherit' });
if (r.status !== 0 || !fs.existsSync(exe)) {
  console.error(`build failed (exit ${r.status})`);
  process.exit(1);
}
fs.rmSync(work, { recursive: true, force: true });
const mb = (fs.statSync(exe).size / 1024 / 1024).toFixed(1);
console.log(`built ${exe} (${mb} MB, Node ${process.version}, ${files.length} embedded files, app ${manifest.version}-${manifest.hash})`);
