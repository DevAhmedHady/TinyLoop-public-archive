import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CONFIG, type Config } from '../config.js';

export function tmpDir(prefix = 'tinyloop-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function testConfig(over: Partial<Config> = {}): Config {
  return { ...DEFAULT_CONFIG, shell: process.platform === 'win32' ? 'powershell' : 'bash', ...over };
}

export function gitRepo(files: Record<string, string>): string {
  const dir = tmpDir('tinyloop-repo-');
  const g = (...args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  };
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  g('config', 'core.autocrlf', 'false');
  for (const [p, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), c);
  }
  g('add', '-A');
  g('commit', '-q', '-m', 'init');
  return dir;
}

export function gitOut(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}
