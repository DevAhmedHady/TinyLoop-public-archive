/** glob(pattern) via `rg --files`: sorted, 200 paths. */
import { capText, spill } from './cap.js';
import { runProcess } from './proc.js';
import { findRg, RG_MISSING } from './rg.js';
import { fail, ok, str, type Tool } from './types.js';

export const GLOB_MAX_PATHS = 200;

export const globTool: Tool = {
  name: 'glob',
  async run(args, ctx) {
    const pattern = str(args, 'pattern')!.replace(/\\/g, '/').replace(/^\.\//, '');
    const rg = findRg(ctx.config.rgPath);
    if (!rg) return fail(RG_MISSING);
    const r = await runProcess(rg, ['--files', '--color', 'never', '-g', pattern, '-g', '!.git', '-g', '!.tinyloop'], {
      cwd: ctx.workdir,
      timeoutMs: 60_000,
      signal: ctx.signal,
    });
    if (r.exitCode === 1) return ok('no files match');
    if (r.exitCode !== 0) return fail(`glob failed: ${r.output.trim().slice(0, 500)}`);
    const paths = r.output
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter(Boolean)
      .map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const all = paths.join('\n');
    const c = capText(all, { maxLines: GLOB_MAX_PATHS, maxChars: 6000, keep: 'head' });
    if (!c.truncated) return ok(c.text);
    const file = spill(ctx.runDir, ctx.callLabel, 'glob', all);
    return ok(`${c.text}\n[truncated: ${c.keptLines} of ${paths.length} paths; full list in ${file}]`, { spillFile: file });
  },
};
