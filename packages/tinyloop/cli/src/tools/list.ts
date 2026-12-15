/** list(path?, depth?) — list directory entries inside the working directory. */
import fs from 'node:fs';
import path from 'node:path';
import { resolveInWorkdir } from './paths.js';
import { fail, int, ok, str, type Tool } from './types.js';

const MAX_ENTRIES = 200;
const SKIP_DEEP = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'target', '__pycache__']);

export const listTool: Tool = {
  name: 'list',
  async run(args, ctx) {
    const rel = str(args, 'path', false) ?? '.';
    const maxDepth = Math.min(4, Math.max(1, int(args, 'depth') ?? 2));
    const root = resolveInWorkdir(ctx.workdir, rel);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(root);
    } catch {
      return fail(`not found: ${rel}`);
    }
    if (!stat.isDirectory()) return fail(`not a directory: ${rel}`);

    const lines: string[] = [];
    let truncated = false;
    const walk = (dir: string, prefix: string, depth: number): void => {
      if (lines.length >= MAX_ENTRIES) {
        truncated = true;
        return;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (lines.length >= MAX_ENTRIES) {
          truncated = true;
          return;
        }
        if (entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        const relPath = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
        if (entry.isDirectory()) {
          lines.push(`${relPath}/`);
          if (depth < maxDepth && !SKIP_DEEP.has(entry.name)) {
            walk(full, relPath, depth + 1);
          }
        } else {
          let size = '';
          try {
            const bytes = fs.statSync(full).size;
            size = bytes < 1024 ? ` (${bytes} B)` : ` (${(bytes / 1024).toFixed(1)} KB)`;
          } catch {
            // Skip size if stat fails on a transient entry.
          }
          lines.push(`${relPath}${size}`);
        }
      }
    };

    walk(root, '', 1);
    if (lines.length === 0) return ok('(empty directory)');
    if (truncated) lines.push(`[truncated at ${MAX_ENTRIES} entries; narrow with path or glob]`);
    return ok(lines.join('\n'));
  },
};
