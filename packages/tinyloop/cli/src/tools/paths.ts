/** Working-directory confinement for file tools (TaskPlans/M1.md T1.3). */
import fs from 'node:fs';
import path from 'node:path';

export class PathError extends Error {}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const norm = (p: string): string => (caseInsensitive ? p.toLowerCase() : p);

/** realpath of the longest existing ancestor, plus the remaining segments. */
function realish(p: string): string {
  let current = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return p;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(norm(root), norm(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * A model-written path in this OS's form. Windows: `/` becomes `\`, and a
 * Git Bash or WSL drive path (`/c/src`, `/mnt/c/src`) becomes `C:\src`.
 * Linux and macOS: `\` becomes `/` (a model trained on Windows output writes
 * `src\app.ts`; a real backslash in a file name is rare enough to give up).
 */
export function nativePath(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const drive = /^\/(?:mnt\/)?([a-zA-Z])(?=\/|$)/.exec(p);
    const q = drive ? `${drive[1]!.toUpperCase()}:${p.slice(drive[0].length) || '/'}` : p;
    return q.replace(/\//g, '\\');
  }
  return p.replace(/\\/g, '/');
}

/** Resolve a model-supplied path; throws PathError when it leaves the workdir. */
export function resolveInWorkdir(workdir: string, p: string): string {
  if (p.trim() === '') throw new PathError('path is empty');
  const root = realish(path.resolve(workdir));
  const abs = realish(path.resolve(root, nativePath(p)));
  if (!isInside(root, abs)) throw new PathError(`path is outside the working directory: ${p}`);
  const rel = norm(path.relative(root, abs)).split(path.sep);
  if (rel[0] === '.git' || rel[0] === '.tinyloop') throw new PathError(`path is not allowed: ${p}`);
  return abs;
}

export function displayPath(workdir: string, abs: string): string {
  const rel = path.relative(realish(path.resolve(workdir)), abs);
  return rel.split(path.sep).join('/') || '.';
}
