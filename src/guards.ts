/**
 * Loop guards (plan §6.5, TaskPlans/M4.md T4.2): repeated identical calls and
 * turns without progress.
 */
export const REPEAT_WARN = 3;
export const REPEAT_FAIL = 5;
export const NO_PROGRESS_TURNS = 8;

export const REPEAT_WARNING = `You have made this exact call ${REPEAT_WARN} times. Its result will not change; try something else.`;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

export function callKey(name: string, args: Record<string, unknown>): string {
  return `${name}:${JSON.stringify(canonical(args))}`;
}

export class RepeatGuard {
  private lastKey: string | null = null;
  private count = 0;

  /** Record a call; returns 'ok', 'warn' or 'fail'. */
  record(key: string): 'ok' | 'warn' | 'fail' {
    if (key === this.lastKey) this.count++;
    else {
      this.lastKey = key;
      this.count = 1;
    }
    if (this.count >= REPEAT_FAIL) return 'fail';
    if (this.count >= REPEAT_WARN) return 'warn';
    return 'ok';
  }
}

export class ProgressGuard {
  private idleTurns = 0;
  private readonly commands = new Set<string>();

  /** A successful write/edit, or a shell command not seen before, is progress. */
  noteShell(command: string): boolean {
    const key = command.trim().replace(/\s+/g, ' ');
    if (this.commands.has(key)) return false;
    this.commands.add(key);
    return true;
  }

  /** Call once per turn with whether it made progress; true means stuck. */
  endTurn(progress: boolean): boolean {
    this.idleTurns = progress ? 0 : this.idleTurns + 1;
    return this.idleTurns >= NO_PROGRESS_TURNS;
  }
}
