/**
 * Exe-only parts of tinyloop.exe (sea/launcher.cjs loads this; the npm build does not):
 * the menu shown when the exe starts with no command (for example on double-click),
 * and `tinyloop install` / `tinyloop uninstall` for the current user, no admin rights.
 *
 * install:   copies the exe to %LOCALAPPDATA%\Programs\TinyLoop\tinyloop.exe, adds that
 *            folder to the user Path (HKCU\Environment, via [Environment]::SetEnvironmentVariable,
 *            which also tells Windows the setting changed) and adds a Start Menu shortcut.
 * uninstall: reverses all three and deletes the unpacked app files in %LOCALAPPDATA%\tinyloop.
 */
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');

const local = process.env.LOCALAPPDATA || '';
const INSTALL_DIR = path.join(local, 'Programs', 'TinyLoop');
const INSTALLED_EXE = path.join(INSTALL_DIR, 'tinyloop.exe');
const APP_CACHE = path.join(local, 'tinyloop');
const SHORTCUT = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'TinyLoop.lnk');

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function ps(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`PowerShell failed: ${(r.stderr || r.stdout || '').trim()}`);
  return (r.stdout || '').trim();
}

const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

function userPath() {
  return ps("[Environment]::GetEnvironmentVariable('Path','User')");
}

function setUserPath(value) {
  ps(`[Environment]::SetEnvironmentVariable('Path', ${psq(value)}, 'User')`);
}

const splitPath = (p) => (p || '').split(';').filter((x) => x.trim() !== '');

function isInstalled() {
  return fs.existsSync(INSTALLED_EXE);
}

function onPath(cmd) {
  const r = spawnSync('where.exe', [cmd], { encoding: 'utf8', windowsHide: true });
  return r.status === 0;
}

function install() {
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  if (!same(process.execPath, INSTALLED_EXE)) fs.copyFileSync(process.execPath, INSTALLED_EXE);
  console.log(`Installed ${INSTALLED_EXE}`);

  const entries = splitPath(userPath());
  if (entries.some((e) => same(e.replace(/\\+$/, ''), INSTALL_DIR))) {
    console.log('Already on your user Path.');
  } else {
    setUserPath([...entries, INSTALL_DIR].join(';'));
    console.log(`Added ${INSTALL_DIR} to your user Path.`);
  }

  fs.mkdirSync(path.dirname(SHORTCUT), { recursive: true });
  ps(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psq(SHORTCUT)}); $s.TargetPath = ${psq(INSTALLED_EXE)}; $s.WorkingDirectory = ${psq(process.env.USERPROFILE || INSTALL_DIR)}; $s.Description = 'TinyLoop coding-agent harness'; $s.Save()`);
  console.log('Added a Start Menu shortcut "TinyLoop".');

  const missing = [];
  if (!onPath('git')) missing.push('  git:     winget install Git.Git');
  if (!onPath('rg')) missing.push('  ripgrep: winget install BurntSushi.ripgrep.MSVC');
  if (missing.length) console.log(`\nTinyLoop also needs these, which were not found on Path:\n${missing.join('\n')}`);
  console.log('\nOpen a NEW terminal (Path is read when it starts) and run:  tinyloop --help');
  return 0;
}

function uninstall() {
  const entries = splitPath(userPath());
  const kept = entries.filter((e) => !same(e.replace(/\\+$/, ''), INSTALL_DIR));
  if (kept.length !== entries.length) {
    setUserPath(kept.join(';'));
    console.log(`Removed ${INSTALL_DIR} from your user Path.`);
  }
  if (fs.existsSync(SHORTCUT)) {
    fs.rmSync(SHORTCUT, { force: true });
    console.log('Removed the Start Menu shortcut.');
  }
  if (fs.existsSync(APP_CACHE)) {
    // The running exe's unpacked files are already loaded; Windows lets us delete them.
    for (const e of fs.readdirSync(APP_CACHE)) if (e.startsWith('app-')) fs.rmSync(path.join(APP_CACHE, e), { recursive: true, force: true });
    if (fs.readdirSync(APP_CACHE).length === 0) fs.rmSync(APP_CACHE, { recursive: true, force: true });
    console.log(`Removed unpacked files in ${APP_CACHE}.`);
  }
  if (fs.existsSync(INSTALLED_EXE)) {
    if (same(process.execPath, INSTALLED_EXE)) {
      // A running exe cannot delete itself: a cmd started through WMI (so it is not in this
      // process's job and survives our exit) waits a few seconds, then deletes it.
      // (ping, not timeout: timeout fails without a console.)
      const cmdLine = `cmd.exe /d /c ping -n 4 127.0.0.1 >nul & del /f /q "${INSTALLED_EXE}" & rmdir "${INSTALL_DIR}"`;
      ps(`Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${psq(cmdLine)} } | Out-Null`);
      console.log(`${INSTALLED_EXE} will be deleted when this window closes.`);
    } else {
      fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
      console.log(`Removed ${INSTALL_DIR}.`);
    }
  } else {
    console.log('TinyLoop was not installed.');
  }
  return 0;
}

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } catch {
    return 'q'; // stdin closed
  } finally {
    rl.close();
  }
}

/** Interactive menu; `run(args)` runs a TinyLoop command and returns its exit code. */
async function menu(version, run) {
  console.log(`TinyLoop ${version} — a lean local coding-agent harness for the NInfer server.`);
  console.log(isInstalled() ? `Installed: ${INSTALLED_EXE}` : 'Not installed yet: choose "i" to install it for this user (no admin needed).');
  console.log('From any terminal you can also run commands directly, for example:  tinyloop chat\n');
  for (;;) {
    console.log('  1  Chat with the model in a folder');
    console.log('  2  Check a plan file');
    console.log('  3  Run a plan file');
    console.log('  4  Show the latest run status of a repository');
    console.log('  5  Show all commands (help)');
    console.log(isInstalled() ? '  u  Uninstall TinyLoop' : '  i  Install TinyLoop for this user');
    console.log('  q  Quit');
    const choice = (await ask('\nChoose: ')).toLowerCase();
    let code = null;
    try {
      if (choice === '1') {
        const dir = (await ask(`Folder [${process.cwd()}]: `)) || process.cwd();
        code = await run(['chat', '--workdir', dir.replace(/^"|"$/g, '')]);
      } else if (choice === '2' || choice === '3') {
        const plan = (await ask('Plan file (.yaml): ')).replace(/^"|"$/g, '');
        if (plan) code = await run([choice === '2' ? 'check' : 'run', plan]);
      } else if (choice === '4') {
        const dir = (await ask(`Repository folder [${process.cwd()}]: `)) || process.cwd();
        code = await run(['status', 'latest', '--repo', dir.replace(/^"|"$/g, '')]);
      } else if (choice === '5') {
        code = await run(['--help']);
      } else if (choice === 'i' && !isInstalled()) {
        code = install();
      } else if (choice === 'u' && isInstalled()) {
        code = uninstall();
        if (same(process.execPath, INSTALLED_EXE)) {
          await ask('\nPress Enter to close.');
          return 0;
        }
      } else if (choice === 'q' || choice === '') {
        return 0;
      } else {
        console.log('Unknown choice.');
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      code = 1;
    }
    if (code !== null) await ask(`\n(exit code ${code}) Press Enter to return to the menu.`);
    console.log('');
  }
}

module.exports = { install, uninstall, menu };
