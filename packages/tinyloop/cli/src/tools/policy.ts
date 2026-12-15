/**
 * Shell deny-list (plan §6.5, TaskPlans/M4.md T4.4). Blocks destructive,
 * external-publish, or out-of-workspace commands by default while allowing
 * normal local git workflows (commit, merge, rebase, switch, branch, worktree).
 */
import path from 'node:path';
import { isInside } from './paths.js';

export interface DenyRule {
  name: string;
  test: (command: string, workdir: string) => boolean;
}

const re = (name: string, pattern: RegExp): DenyRule => ({ name, test: (c) => pattern.test(c) });
/** `git` plus global options such as `-C dir` or `-c k=v`, before the subcommand. */
const G = String.raw`\bgit(?:\.exe)?(?:\s+(?:-[Cc]\s+\S+|--?[\w-]+(?:=\S+)?))*\s+`;
const git = (name: string, rest: string, flags = 'i'): DenyRule => re(name, new RegExp(G + rest, flags));
/**
 * End of a git subcommand name. `\b` is not enough: it matches before `-`, so
 * `merge\b` also caught `git merge-file` and `git merge-base`. A bare help
 * request (`git merge --help`, `-h`) changes nothing, so it is allowed too.
 */
const END = String.raw`(?![\w-])(?!\s+(?:--help|-h)(?:\s|$|[;&|]))`;

/** Targets of recursive deletes, very roughly: the non-flag words after the verb. */
function deleteTargets(command: string): string[] {
  const out: string[] = [];
  const verbs = /(?:^|[;&|\n(]\s*)(?:rm|rmdir|rd|del|remove-item|ri)\b([^;&|\n]*)/gi;
  for (const m of command.matchAll(verbs)) {
    const rest = m[1] ?? '';
    if (!/(^|\s)(-r\b|-rf\b|-fr\b|-recurse\b|\/s\b|-Recurse\b)/i.test(rest)) continue;
    for (const word of rest.match(/"[^"]*"|'[^']*'|\S+/g) ?? []) {
      const w = word.replace(/^["']|["']$/g, '');
      if (w === '' || w.startsWith('-') || /^\/[a-z]$/i.test(w)) continue;
      if (/^(-path|-literalpath)$/i.test(w)) continue;
      out.push(w);
    }
  }
  return out;
}

export const DEFAULT_RULES: DenyRule[] = [
  git('git push', String.raw`push${END}`),
  git('git reset --hard', String.raw`reset${END}[^;&|\n]*--hard`),
  git('git clean', String.raw`clean${END}`),
  git('git checkout -- .', String.raw`checkout\s+(?:\S+\s+)?--\s+\.`),
  git('git restore .', String.raw`restore\s+(?:--\S+\s+)*\.(?:\s|$)`),
  re('package publish', /\b(npm|pnpm|yarn)\s+publish\b|\bdotnet\s+nuget\s+push\b|\bnuget(\.exe)?\s+push\b/i),
  re('machine control', /\b(Format-Volume|Stop-Computer|Restart-Computer|shutdown(\.exe)?)\b/i),
  {
    name: 'recursive delete outside the working directory',
    test: (c, workdir) =>
      deleteTargets(c).some((t) => {
        if (/[$%`~]/.test(t)) return true; // variables or home: cannot prove the target is inside
        if (process.platform !== 'win32' && /^([A-Za-z]:)?[\\]/.test(t.replace(/^[A-Za-z]:/, (d) => d + '\\'))) return true;
        const abs = path.resolve(workdir, t);
        return !isInside(workdir, abs) || path.resolve(workdir) === abs;
      }),
  },
];

export function checkCommand(
  command: string,
  workdir: string,
  extra: readonly string[] = [],
  disabled: readonly string[] = [],
): string | null {
  const skip = disabled.length === 0 ? null : new Set(disabled);
  for (const rule of DEFAULT_RULES) {
    if (skip?.has(rule.name)) continue;
    if (rule.test(command, workdir)) return rule.name;
  }
  for (const pattern of extra) {
    if (pattern.trim() === '') continue;
    try {
      if (new RegExp(pattern, 'i').test(command)) return pattern;
    } catch {
      // Invalid regex syntax: fall back to case-insensitive literal match so a typo cannot crash shell execution.
      if (command.toLowerCase().includes(pattern.toLowerCase())) return pattern;
    }
  }
  return null;
}
