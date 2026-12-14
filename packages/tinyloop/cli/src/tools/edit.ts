/** edit(path, old_string, new_string, replace_all?) — matches on LF-normalised text. */
import fs from 'node:fs';
import { displayPath, resolveInWorkdir } from './paths.js';
import { detectShape, normalize, restore } from './text.js';
import { bool, fail, ok, str, type Tool } from './types.js';

function countOccurrences(haystack: string, needle: string): number {
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n++;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return n;
}

function snippet(text: string, index: number, inserted: string): string {
  const before = text.slice(0, index).split('\n');
  const startLine = Math.max(1, before.length - 1);
  const lines = text.split('\n');
  const endLine = Math.min(lines.length, before.length + inserted.split('\n').length);
  const out: string[] = [];
  for (let i = startLine; i <= endLine; i++) out.push(`${i}\t${lines[i - 1]}`);
  return out.join('\n');
}

export const editTool: Tool = {
  name: 'edit',
  async run(args, ctx) {
    const p = str(args, 'path')!;
    const oldS = normalize(str(args, 'old_string')!);
    const newS = normalize(str(args, 'new_string')!);
    const all = bool(args, 'replace_all') ?? false;
    const abs = resolveInWorkdir(ctx.workdir, p);
    if (!fs.existsSync(abs)) return fail(`file not found: ${p}; use write to create a new file`);
    if (oldS === '') return fail('old_string is empty; use write to replace a whole file');
    if (oldS === newS) return fail('old_string and new_string are identical; nothing to change');
    const raw = fs.readFileSync(abs, 'utf8');
    const shape = detectShape(raw);
    const text = normalize(raw);
    const count = countOccurrences(text, oldS);
    if (count === 0) return fail(`old_string not found in ${p}; read the file again and copy the exact text`);
    if (count > 1 && !all) return fail(`old_string matches ${count} places in ${p}; add more context or set replace_all`);
    const first = text.indexOf(oldS);
    const updated = all ? text.split(oldS).join(newS) : text.slice(0, first) + newS + text.slice(first + oldS.length);
    fs.writeFileSync(abs, restore(updated, shape));
    ctx.readFiles.add(abs);
    const head = `edited ${displayPath(ctx.workdir, abs)}` + (all ? ` (${count} replacements)` : '');
    return ok(`${head}\n${snippet(updated, first, newS)}`, { mutated: true });
  },
};
