/** Minimal glob matcher for allowed_paths: `*`, `**`, `?`, `{a,b}`. */
const cache = new Map<string, RegExp>();

function expandBraces(glob: string): string[] {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m) return [glob];
  const [whole, inner] = [m[0], m[1] ?? ''];
  return inner.split(',').flatMap((alt) => expandBraces(glob.slice(0, m.index) + alt + glob.slice(m.index + whole.length)));
}

function toRegex(glob: string, caseInsensitive: boolean): RegExp {
  const key = `${caseInsensitive ? 'i' : 's'}:${glob}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const parts = expandBraces(glob.replace(/\\/g, '/').replace(/^\.\//, '')).map((g) => {
    let re = '';
    for (let i = 0; i < g.length; i++) {
      const c = g[i]!;
      if (c === '*') {
        if (g[i + 1] === '*') {
          const slashAfter = g[i + 2] === '/';
          re += slashAfter ? '(?:.*/)?' : '.*';
          i += slashAfter ? 2 : 1;
        } else re += '[^/]*';
      } else if (c === '?') re += '[^/]';
      else re += c.replace(/[.+^$()|[\]{}\\]/g, '\\$&');
    }
    // A pattern naming a folder ("src/" or "src") also matches files below it.
    if (g.endsWith('/')) re += '.*';
    return re;
  });
  const regex = new RegExp(`^(?:${parts.join('|')})$`, caseInsensitive ? 'i' : '');
  cache.set(key, regex);
  return regex;
}

export function matchesGlob(filePath: string, glob: string, caseInsensitive = process.platform === 'win32'): boolean {
  const p = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  return toRegex(glob, caseInsensitive).test(p);
}

export function matchesAny(filePath: string, globs: string[], caseInsensitive?: boolean): boolean {
  return globs.some((g) => matchesGlob(filePath, g, caseInsensitive));
}
