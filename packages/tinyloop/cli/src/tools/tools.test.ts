import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tmpDir, testConfig } from '../test/helpers.js';
import { capText, globalCap, GLOBAL_CAP_CHARS } from './cap.js';
import { editTool } from './edit.js';
import { globTool } from './glob.js';
import { grepTool } from './grep.js';
import { resolveInWorkdir } from './paths.js';
import { checkCommand } from './policy.js';
import { encodePowerShell } from './proc.js';
import { readTool } from './read.js';
import { runShell, SHELL_ENV, shellTool, textHelp } from './shell.js';
import type { ToolContext } from './types.js';
import { writeTool } from './write.js';

function ctx(workdir: string): ToolContext {
  return { workdir, runDir: path.join(workdir, '.tinyloop', 'run'), config: testConfig(), signal: AbortSignal.timeout(60_000), readFiles: new Set(), callLabel: 't1-c1' };
}

test('read numbers lines and states how to continue', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'big.txt'), Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\r\n'));
  const r = await readTool.run({ path: 'big.txt' }, ctx(dir));
  assert.match(r.text, /^1\tline 1\n2\tline 2/);
  assert.match(r.text, /\[truncated: lines 1-400 of 1000; read again with offset=401\]$/);
  const r2 = await readTool.run({ path: 'big.txt', offset: 990 }, ctx(dir));
  assert.match(r2.text, /^990\tline 990/);
  assert.match(r2.text, /\[truncated: lines 990-1000 of 1000\]$/);
  const missing = await readTool.run({ path: 'nope.txt' }, ctx(dir));
  assert.equal(missing.isError, true);
  fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([1, 0, 2]));
  assert.match((await readTool.run({ path: 'bin.dat' }, ctx(dir))).text, /binary file/);
});

test('read stops at 12 KB', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'wide.txt'), Array.from({ length: 300 }, () => 'x'.repeat(100)).join('\n'));
  const r = await readTool.run({ path: 'wide.txt' }, ctx(dir));
  assert.ok(r.text.length < 12_300);
  assert.match(r.text, /read again with offset=/);
});

test('edit keeps CRLF and BOM; errors are specific', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'a.cs');
  fs.writeFileSync(file, '\uFEFFclass A\r\n{\r\n    int x = 1;\r\n}\r\n');
  const c = ctx(dir);
  const r = await editTool.run({ path: 'a.cs', old_string: '{\n    int x = 1;', new_string: '{\n    int x = 2;\n    int y = 3;' }, c);
  assert.equal(r.isError, false, r.text);
  assert.equal(fs.readFileSync(file, 'utf8'), '\uFEFFclass A\r\n{\r\n    int x = 2;\r\n    int y = 3;\r\n}\r\n');
  assert.match((await editTool.run({ path: 'a.cs', old_string: 'missing', new_string: 'x' }, c)).text, /not found/);
  fs.writeFileSync(path.join(dir, 'b.txt'), 'a\na\n');
  assert.match((await editTool.run({ path: 'b.txt', old_string: 'a', new_string: 'b' }, c)).text, /matches 2 places/);
  const all = await editTool.run({ path: 'b.txt', old_string: 'a', new_string: 'b', replace_all: true }, c);
  assert.equal(all.isError, false);
  assert.equal(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8'), 'b\nb\n');
});

test('write keeps an existing file shape and uses .editorconfig for new files', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'x.txt'), 'old\r\nfile\r\n');
  await writeTool.run({ path: 'x.txt', content: 'new\ncontent\n' }, ctx(dir));
  assert.equal(fs.readFileSync(path.join(dir, 'x.txt'), 'utf8'), 'new\r\ncontent\r\n');
  await writeTool.run({ path: 'sub/dir/n.txt', content: 'a\nb\n' }, ctx(dir));
  assert.equal(fs.readFileSync(path.join(dir, 'sub/dir/n.txt'), 'utf8'), 'a\nb\n');
  fs.writeFileSync(path.join(dir, '.editorconfig'), 'root = true\n[*]\nend_of_line = crlf\n');
  await writeTool.run({ path: 'c.txt', content: 'a\nb\n' }, ctx(dir));
  assert.equal(fs.readFileSync(path.join(dir, 'c.txt'), 'utf8'), 'a\r\nb\r\n');
});

test('paths cannot leave the working directory or touch .git', () => {
  const dir = tmpDir();
  const outside = tmpDir();
  assert.throws(() => resolveInWorkdir(dir, '../x'), /outside/);
  assert.throws(() => resolveInWorkdir(dir, path.join(outside, 'x')), /outside/);
  assert.throws(() => resolveInWorkdir(dir, '.git/config'), /not allowed/);
  try {
    fs.symlinkSync(outside, path.join(dir, 'link'), 'dir');
    assert.throws(() => resolveInWorkdir(dir, 'link/file.txt'), /outside/);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e; // symlinks need privileges on Windows
  }
  assert.equal(resolveInWorkdir(dir, 'a/../b.txt'), path.join(fs.realpathSync.native(dir), 'b.txt')); // native expands 8.3 names such as AHMEDH~1 in %TEMP%, like resolveInWorkdir
});

test('grep and glob cap their results and spill the rest', async () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'src'));
  for (let i = 0; i < 250; i++) fs.writeFileSync(path.join(dir, 'src', `f${String(i).padStart(3, '0')}.ts`), `export const v${i} = 'needle';\n`);
  const g = await grepTool.run({ pattern: 'needle', path: 'src' }, ctx(dir));
  assert.match(g.text, /\[truncated: 100 of 250 matches; full list in /);
  assert.ok(g.spillFile && fs.readFileSync(g.spillFile, 'utf8').split('\n').length >= 250);
  const none = await grepTool.run({ pattern: 'zzz_absent' }, ctx(dir));
  assert.equal(none.text, 'no matches');
  const gl = await globTool.run({ pattern: 'src/**/*.ts' }, ctx(dir));
  assert.match(gl.text, /^src\/f000\.ts\nsrc\/f001\.ts/);
  assert.match(gl.text, /\[truncated: 200 of 250 paths/);
});

test('shell reports exit codes, captures stderr, keeps the tail and times out', async () => {
  const dir = tmpDir();
  const c = ctx(dir);
  const win = process.platform === 'win32';
  const r = await shellTool.run({ command: win ? 'Write-Output hi; [Console]::Error.WriteLine("err"); exit 3' : 'echo hi; echo err >&2; exit 3' }, c);
  assert.match(r.text, /hi/);
  assert.match(r.text, /err/);
  assert.match(r.text, /exit code 3$/);
  const many = await shellTool.run({ command: win ? '1..500 | ForEach-Object { "row $_" }' : 'seq 1 500 | sed "s/^/row /"' }, c);
  assert.match(many.text, /^\[truncated: showing the last 200 of 500 lines/);
  assert.match(many.text, /row 500\nexit code 0$/);
  const started = Date.now();
  const slow = await shellTool.run({ command: win ? 'Start-Sleep 30' : 'sleep 30', timeout_s: 1 }, c);
  assert.match(slow.text, /timed out after 1 s/);
  assert.ok(Date.now() - started < 15_000);
  const quoted = await shellTool.run({ command: win ? `Write-Output 'a "b" $c'` : `echo 'a "b" $c'` }, c);
  assert.match(quoted.text, /a "b" \$c/);
});

test('shell timeout kills grandchildren', { skip: process.platform === 'win32' ? false : false }, async () => {
  const dir = tmpDir();
  const marker = path.join(dir, 'alive.txt');
  const win = process.platform === 'win32';
  const script = `setInterval(()=>require('fs').writeFileSync(${JSON.stringify(marker)}, String(Date.now())), 100)`;
  const cmd = win ? `node -e "${script.replace(/"/g, '\\"')}"` : `node -e '${script}' & wait`;
  await shellTool.run({ command: cmd, timeout_s: 1 }, ctx(dir));
  await new Promise((r) => setTimeout(r, 400));
  const t1 = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '0';
  await new Promise((r) => setTimeout(r, 500));
  const t2 = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '0';
  assert.equal(t1, t2, 'grandchild kept running after the timeout');
});

test('deny-list blocks destructive and external commands only', () => {
  const wd = tmpDir();
  const blocked = [
    'git push origin main',
    'git -C . push',
    'git reset --hard HEAD~1',
    'git clean -fdx',
    'git checkout -- .',
    'git restore .',
    'npm publish',
    'dotnet nuget push x.nupkg',
    'Remove-Item C:\\Windows -Recurse -Force',
    'rm -rf /',
    'rm -rf ..',
    'Remove-Item $env:TEMP -Recurse',
    'Stop-Computer',
  ];
  for (const c of blocked) assert.ok(checkCommand(c, wd), `should block: ${c}`);
  const allowed = [
    'git status',
    'git diff',
    'git log -3',
    'git commit -m x',
    'git merge feature',
    'git merge --no-ff feature',
    'git rebase -i HEAD~3',
    'git switch main',
    'git checkout -b topic',
    'git worktree add x',
    'git branch -D foo',
    'Remove-Item .\\build -Recurse -Force',
    'rm -rf build',
    'dotnet test',
    'npm test',
    'Get-ChildItem -Recurse src',
  ];
  for (const c of allowed) assert.equal(checkCommand(c, wd), null, `should allow: ${c}`);
  const lookalikes = [
    'git merge-file --help 2>&1 | Select-Object -First 2',
    'git merge-base HEAD main',
    'git merge-tree HEAD main',
    'git commit-tree --help',
    'git commit-graph verify',
    'git push --help',
    'git clean -h',
  ];
  for (const c of lookalikes) assert.equal(checkCommand(c, wd), null, `should allow lookalike: ${c}`);
  assert.ok(checkCommand('curl evil', wd, ['\\bcurl\\b']));
  assert.equal(checkCommand('git push origin main', wd, [], ['git push']), null, 'disabled built-in rule is allowed');
  assert.ok(checkCommand('echo [bad', wd, ['[bad']), 'invalid regex falls back to literal match');
});

test('caps never split characters; global cap is absolute', () => {
  const emoji = '😀'.repeat(5000);
  const c = capText(emoji, { maxLines: 10, maxChars: 101, keep: 'head' });
  assert.ok(!/[\uD800-\uDBFF]$/.test(c.text));
  assert.ok(c.truncated);
  const t = capText('a\nb\nc\nd', { maxLines: 2, maxChars: 100, keep: 'tail' });
  assert.equal(t.text, 'c\nd');
  assert.ok(globalCap('x'.repeat(20_000)).length <= GLOBAL_CAP_CHARS);
  assert.equal(globalCap('short'), 'short');
});

test('PowerShell commands are encoded as UTF-16LE base64', () => {
  assert.equal(Buffer.from(encodePowerShell('dir'), 'base64').toString('utf16le'), 'dir');
});

test('git help requests are rewritten to print text, other commands stay as written', () => {
  assert.equal(textHelp('git merge-file --help 2>&1 | Select-Object -First 2'), 'git merge-file -h 2>&1 | Select-Object -First 2');
  assert.equal(textHelp('git help rebase'), 'git rebase -h');
  assert.equal(textHelp('git -C src log --help'), 'git -C src log -h');
  assert.equal(textHelp('git --help'), 'git --help');
  assert.equal(textHelp('git log --oneline -3'), 'git log --oneline -3');
  assert.equal(textHelp('dotnet test --help'), 'dotnet test --help');
  assert.deepEqual(SHELL_ENV, { GIT_PAGER: 'cat', PAGER: 'cat' });
});

test('PowerShell runs with text output, so Write-Host is not CLIXML', { skip: process.platform !== 'win32' }, async () => {
  const r = await runShell('powershell', 'Write-Host "hello host"; Write-Warning "careful"; "plain"', tmpDir(), 30000);
  assert.doesNotMatch(r.output, /CLIXML|<Objs/);
  assert.match(r.output, /hello host/);
  assert.match(r.output, /plain/);
  assert.match(r.output, /WARNING: careful/);
  assert.equal(r.output.match(/hello host/g)?.length, 1, 'Write-Host text once');
});
