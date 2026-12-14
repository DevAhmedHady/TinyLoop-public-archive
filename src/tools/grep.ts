/** grep(pattern, path?, glob?) over ripgrep: 100 matches, 200 chars per line. */
import { capText, spill } from './cap.js';
import { displayPath, resolveInWorkdir } from './paths.js';
import { runProcess } from './proc.js';
import { findRg, RG_MISSING } from './rg.js';
import { fail, ok, str, type Tool } from './types.js';

export const GREP_MAX_MATCHES = 100;

export const grepTool: Tool = {
  name: 'grep',
  async run(args, ctx) {
    const pattern = str(args, 'pattern')!;
    const p = str(args, 'path', false) ?? '.';
    const glob = str(args, 'glob', false);
    const rg = findRg(ctx.config.rgPath);
    if (!rg) return fail(RG_MISSING);
    const abs = resolveInWorkdir(ctx.workdir, p);
    const rel = displayPath(ctx.workdir, abs);
    const rgArgs = ['--line-number', '--no-heading', '--color', 'never', '--max-columns', '200', '--max-columns-preview', '--sort', 'path'];
    if (glob) rgArgs.push('-g', glob);
    rgArgs.push('-e', pattern, '--', rel);
    const r = await runProcess(rg, rgArgs, { cwd: ctx.workdir, timeoutMs: 60_000, signal: ctx.signal });
    if (r.exitCode === 1) return ok('no matches');
    if (r.exitCode !== 0) return fail(`grep failed: ${r.output.trim().slice(0, 500)}`);
    const lines = r.output.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const c = capText(lines, { maxLines: GREP_MAX_MATCHES, maxChars: 6000, keep: 'head' });
    if (!c.truncated) return ok(c.text);
    const file = spill(ctx.runDir, ctx.callLabel, 'grep', lines);
    return ok(`${c.text}\n[truncated: ${c.keptLines} of ${c.totalLines} matches; full list in ${file}]`, { spillFile: file });
  },
};
