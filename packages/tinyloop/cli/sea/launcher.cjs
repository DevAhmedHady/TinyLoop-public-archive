/**
 * Entry point of tinyloop.exe (Node single executable application, built by sea/build.mjs).
 *
 * An SEA main script can only require built-in modules, so the compiled harness
 * (lib/**, package.json, the yaml dependency) is embedded as assets. On first run they
 * are written to %LOCALAPPDATA%\tinyloop\app-<version>-<hash>\ and loaded from there;
 * later runs reuse that folder. Nothing else is installed.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const sea = require('node:sea');

const manifest = JSON.parse(sea.getAsset('manifest.json', 'utf8'));
const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share');
const appDir = path.join(base, 'tinyloop', `app-${manifest.version}-${manifest.hash}`);
const done = path.join(appDir, '.complete');

if (!fs.existsSync(done)) {
  const tmp = `${appDir}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const rel of manifest.files) {
    const target = path.join(tmp, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(sea.getAsset(rel)));
  }
  fs.writeFileSync(path.join(tmp, '.complete'), `${new Date().toISOString()}\n`);
  try {
    fs.renameSync(tmp, appDir);
  } catch (err) {
    // Another process finished first: use its copy.
    fs.rmSync(tmp, { recursive: true, force: true });
    if (!fs.existsSync(done)) throw err;
  }
}

// lib/main.js is an ES module without top-level await, so require() can load it.
const load = createRequire(path.join(appDir, 'lib', 'main.js'));
const { main } = load('./main.js');
const { ConfigError } = load('./config.js');
const EXIT_INFRA = 3;
const win = load('../sea/windows.cjs');
const args = process.argv.slice(2);
let job;
if (args[0] === 'install') job = Promise.resolve().then(win.install);
else if (args[0] === 'uninstall') job = Promise.resolve().then(win.uninstall);
// No command and a console to talk to (for example a double-click): show the menu instead
// of printing help and closing the window.
else if (args.length === 0 && (process.stdin.isTTY || process.env.TINYLOOP_FORCE_MENU === '1')) job = win.menu(manifest.version, main);
else job = main(args);
// Same handling as the end of src/main.ts.
job.then(
  (code) => process.exit(code),
  (err) => {
    const isConfig = err instanceof ConfigError;
    console.error(isConfig ? err.message : err instanceof Error ? (err.stack || err.message) : String(err));
    process.exit(isConfig ? 1 : EXIT_INFRA);
  },
);
