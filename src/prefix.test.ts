import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PREFIX, SYSTEM_PROMPT, TOOL_NAMES, TOOLS_JSON } from './prefix.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

test('prefix hash is identical across processes, cwd, TZ and env', () => {
  // A file URL, not a bare path: on Windows import('C:/...') fails with ERR_UNSUPPORTED_ESM_URL_SCHEME.
  const script = `import('${pathToFileURL(path.join(here, 'prefix.js')).href}').then(m=>console.log(m.PREFIX.sha256))`;
  const a = execFileSync(process.execPath, ['-e', script], { cwd: os.tmpdir(), env: { ...process.env, TZ: 'Asia/Tokyo', LANG: 'ar_EG.UTF-8', FOO: '1' }, encoding: 'utf8' }).trim();
  const b = execFileSync(process.execPath, ['-e', script], { cwd: root, env: { ...process.env, TZ: 'UTC', LANG: 'C' }, encoding: 'utf8' }).trim();
  assert.equal(a, PREFIX.sha256);
  assert.equal(b, PREFIX.sha256);
});

test('system prompt carries no dates, drive letters or user names', () => {
  assert.doesNotMatch(SYSTEM_PROMPT, /\b(19|20)\d\d\b/);
  assert.doesNotMatch(SYSTEM_PROMPT, /[A-Z]:\\/);
  assert.doesNotMatch(SYSTEM_PROMPT, new RegExp(os.userInfo().username, 'i'));
});

test('tools are valid JSON in the fixed order', () => {
  const tools = JSON.parse(TOOLS_JSON) as { function: { name: string } }[];
  assert.deepEqual(tools.map((t) => t.function.name), [...TOOL_NAMES]);
  assert.equal(JSON.stringify(tools), TOOLS_JSON, 'TOOLS_JSON must be compact canonical JSON');
});

test('prefix stays within the 1,500-token ceiling (3.5 chars per token)', () => {
  assert.ok(PREFIX.toolsJson.length + PREFIX.systemMessageJson.length < 5250);
});

test('PROMPT.md is in sync with src/prefix.ts', () => {
  const md = fs.readFileSync(path.join(root, 'PROMPT.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(md.includes(SYSTEM_PROMPT), 'PROMPT.md must contain the system prompt verbatim');
  assert.ok(md.includes(PREFIX.sha256), 'PROMPT.md must state the current prefix hash');
  for (const t of JSON.parse(TOOLS_JSON) as unknown[]) assert.ok(md.includes(JSON.stringify(t)), 'PROMPT.md must list every tool verbatim');
});
