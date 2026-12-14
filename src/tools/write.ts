/** write(path, content) — keeps an existing file's BOM and line endings. */
import fs from 'node:fs';
import path from 'node:path';
import { displayPath, resolveInWorkdir } from './paths.js';
import { detectShape, normalize, restore, type TextShape } from './text.js';
import { ok, str, type Tool } from './types.js';

/** Line ending for new files: `.editorconfig` `end_of_line`, else LF. */
export function newFileShape(workdir: string): TextShape {
  try {
    const ec = fs.readFileSync(path.join(workdir, '.editorconfig'), 'utf8');
    if (/^\s*end_of_line\s*=\s*crlf\s*$/im.test(ec)) return { bom: false, eol: '\r\n' };
  } catch {
    /* no editorconfig */
  }
  return { bom: false, eol: '\n' };
}

export const writeTool: Tool = {
  name: 'write',
  async run(args, ctx) {
    const p = str(args, 'path')!;
    const content = str(args, 'content')!;
    const abs = resolveInWorkdir(ctx.workdir, p);
    const exists = fs.existsSync(abs);
    const shape = exists ? detectShape(fs.readFileSync(abs, 'utf8')) : newFileShape(ctx.workdir);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const lf = normalize(content);
    fs.writeFileSync(abs, restore(lf, shape));
    ctx.readFiles.add(abs);
    const lines = lf === '' ? 0 : lf.replace(/\n$/, '').split('\n').length;
    return ok(`${exists ? 'replaced' : 'created'} ${displayPath(ctx.workdir, abs)} (${lines} lines)`, { mutated: true });
  },
};
