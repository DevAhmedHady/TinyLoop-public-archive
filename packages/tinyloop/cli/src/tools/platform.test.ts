import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeConfig } from '../config.js';
import { tmpDir } from '../test/helpers.js';
import { nativePath } from './paths.js';
import { detectShell, findGitBash, osName, plainOutput, platformShellEnv, shellExecutable, stripAnsi } from './platform.js';
import { shellCommand } from './proc.js';
import { runShell } from './shell.js';

test('auto picks Windows PowerShell on Windows, bash elsewhere, sh without bash', () => {
  assert.equal(detectShell('win32', () => true), 'powershell');
  assert.equal(detectShell('linux', () => true), 'bash');
  assert.equal(detectShell('darwin', (e) => e === 'bash'), 'bash');
  assert.equal(detectShell('linux', () => false), 'sh');
  assert.equal(mergeConfig({ shell: 'auto' }).shell, detectShell());
  assert.equal(mergeConfig({ shell: 'sh' }).shell, 'sh');
  assert.throws(() => mergeConfig({ shell: 'cmd' }), /must be one of/);
  assert.deepEqual([osName('win32'), osName('darwin'), osName('linux'), osName('freebsd')], ['Windows', 'macOS', 'Linux', 'Linux']);
});

test('shell programs per OS: PowerShell is pwsh outside Windows; scripts are passed unquoted', () => {
  assert.equal(shellExecutable('powershell', 'linux'), 'pwsh');
  assert.equal(shellExecutable('powershell', 'win32'), 'powershell.exe');
  assert.equal(shellExecutable('bash', 'darwin'), 'bash');
  assert.equal(shellExecutable('sh', 'linux'), '/bin/sh');
  const script = `echo "it's $HOME" | grep -c 'x y' && printf '%s\\n' a\\ b`;
  assert.deepEqual(shellCommand('bash', script, 'linux'), { command: 'bash', args: ['-c', script] });
  assert.equal(shellCommand('powershell', 'dir', 'darwin').command, 'pwsh');
});

test('Git Bash is found next to git, never the WSL launcher', () => {
  const files = new Set(['C:\\Program Files\\Git\\bin\\bash.exe']);
  const has = (p: string): boolean => files.has(p);
  assert.equal(findGitBash({}, has, 'C:\\Program Files\\Git\\cmd\\git.exe'), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(findGitBash({}, has, 'C:\\Program Files\\Git\\mingw64\\bin\\git.exe'), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(findGitBash({ ProgramFiles: 'C:\\Program Files' }, has, null), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(findGitBash({ ProgramFiles: 'D:\\Nowhere' }, () => false, null), 'bash');
});

test('UTF-8 locale and no colors for child processes', () => {
  assert.deepEqual(platformShellEnv('win32', {}), { NO_COLOR: '1' });
  assert.deepEqual(platformShellEnv('linux', { LANG: 'en_US.UTF-8' }), { NO_COLOR: '1' });
  assert.deepEqual(platformShellEnv('linux', {}), { NO_COLOR: '1', LC_CTYPE: 'C.UTF-8' });
  assert.deepEqual(platformShellEnv('darwin', { LANG: 'C' }), { NO_COLOR: '1', LC_CTYPE: 'UTF-8' });
  assert.deepEqual(platformShellEnv('linux', { LC_ALL: 'POSIX' }), { NO_COLOR: '1', LC_ALL: 'C.UTF-8' });
});

test('terminal output becomes plain text', () => {
  assert.equal(stripAnsi('\x1b[31mred\x1b[0m \x1b]0;title\x07ok'), 'red ok');
  assert.equal(plainOutput('10%\r50%\r100%\ndone\r\n'), '100%\ndone\n');
});

test('model paths are turned into this OS form', () => {
  assert.equal(nativePath('src\\app.ts', 'linux'), 'src/app.ts');
  assert.equal(nativePath('src/app.ts', 'darwin'), 'src/app.ts');
  assert.equal(nativePath('src/app.ts', 'win32'), 'src\\app.ts');
  assert.equal(nativePath('/c/Users/x/repo/a.ts', 'win32'), 'C:\\Users\\x\\repo\\a.ts');
  assert.equal(nativePath('/mnt/d/repo', 'win32'), 'D:\\repo');
  assert.equal(nativePath('/c', 'win32'), 'C:\\');
  assert.equal(nativePath('/src/app.ts', 'win32'), '\\src\\app.ts');
});

test('a UTF-8 character split across output chunks is decoded whole', { skip: process.platform === 'win32' && shellExecutable('bash') === 'bash' }, async () => {
  const shell = process.platform === 'win32' ? 'bash' : detectShell();
  // 3000 × "é€" (2 + 3 bytes) is larger than one pipe chunk on every OS.
  const r = await runShell(shell, `node -e "process.stdout.write('é€'.repeat(3000))"`, tmpDir(), 30000);
  assert.equal(r.exitCode, 0, r.output);
  assert.equal(r.output, 'é€'.repeat(3000));
});

test('bash or sh runs quoted commands, pipes and exit codes', { skip: process.platform === 'win32' && shellExecutable('bash') === 'bash' }, async () => {
  const shell = process.platform === 'win32' ? 'bash' : detectShell();
  const r = await runShell(shell, `printf '%s|%s\\n' "a b" 'c"d'; echo naïve | tr a-z A-Z; exit 3`, tmpDir(), 30000);
  assert.equal(r.exitCode, 3);
  assert.match(r.output, /^a b\|c"d\nNAïVE\n?$/);
});
