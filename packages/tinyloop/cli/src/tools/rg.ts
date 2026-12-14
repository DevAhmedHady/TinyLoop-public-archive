/** Locate ripgrep once (TaskPlans/M1.md T1.4). */
import { spawnSync } from 'node:child_process';

const cache = new Map<string, string | null>();

export function findRg(configured: string): string | null {
  if (cache.has(configured)) return cache.get(configured) ?? null;
  const candidates = process.platform === 'win32' && !configured.endsWith('.exe') ? [configured, `${configured}.exe`] : [configured];
  let found: string | null = null;
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { windowsHide: true, encoding: 'utf8' });
    if (r.status === 0) {
      found = c;
      break;
    }
  }
  cache.set(configured, found);
  return found;
}

export const RG_MISSING = 'ripgrep (rg) was not found. Install it (Windows: `winget install BurntSushi.ripgrep.MSVC`; macOS: `brew install ripgrep`; Linux: `apt install ripgrep` or your package manager) or set rgPath in tinyloop.config.yaml.';
