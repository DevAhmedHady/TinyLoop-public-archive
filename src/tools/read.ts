/** read(path, offset?, limit?) — plan §3.2: 400 lines or 12 KB. */
import fs from 'node:fs';
import { displayPath, resolveInWorkdir } from './paths.js';
import { normalize } from './text.js';
import { fail, int, ok, str, type Tool } from './types.js';

export const READ_MAX_LINES = 400;
export const READ_MAX_CHARS = 12_000;

export const readTool: Tool = {
  name: 'read',
  async run(args, ctx) {
    const p = str(args, 'path')!;
    const abs = resolveInWorkdir(ctx.workdir, p);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(abs);
    } catch {
      return fail(`file not found: ${p}`);
    }
    if (stat.isDirectory()) return fail(`${p} is a directory; use glob to list files`);
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return ok(`binary file, ${buf.length} bytes`);
    ctx.readFiles.add(abs);
    const lines = normalize(buf.toString('utf8')).split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const total = lines.length;
    const offset = Math.max(1, int(args, 'offset') ?? 1);
    const limit = Math.min(READ_MAX_LINES, Math.max(1, int(args, 'limit') ?? READ_MAX_LINES));
    if (total === 0) return ok(`${displayPath(ctx.workdir, abs)} is empty`);
    if (offset > total) return fail(`offset ${offset} is past the end of the file (${total} lines)`);
    const out: string[] = [];
    let chars = 0;
    let last = offset - 1;
    for (let i = offset - 1; i < total && out.length < limit; i++) {
      const line = `${i + 1}\t${lines[i]}`;
      if (chars + line.length + 1 > READ_MAX_CHARS && out.length > 0) break;
      out.push(line.length > READ_MAX_CHARS ? line.slice(0, READ_MAX_CHARS) + ' [line cut]' : line);
      chars += line.length + 1;
      last = i + 1;
    }
    let text = out.join('\n');
    if (last < total || offset > 1) {
      text += `\n[truncated: lines ${offset}-${last} of ${total}` + (last < total ? `; read again with offset=${last + 1}]` : ']');
    }
    return ok(text);
  },
};
