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
    const key = coreCommand(command);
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

/** Near-duplicate shell commands since the last file change: warn, then stop as stuck. */
export const NEAR_REPEAT_WARN = 4;
export const NEAR_REPEAT_FAIL = 6;
/** Consecutive shell calls with the very same output since the last file change. */
export const SAME_OUTPUT_WARN = 4;
export const SAME_OUTPUT_FAIL = 8;

export const NEAR_REPEAT_WARNING =
  'You have run this command several times in different forms and the result is the same. Changing quoting, redirection or output filters will not change it; try a different approach or answer with what you have.';
export const SAME_OUTPUT_WARNING =
  'Your last shell commands all returned the same output. Running more variations will not help; try a different approach or answer with what you have.';

/** Trailing pipeline stages that only filter or format what the command printed. */
const FILTER = /^(select-object|select|sort-object|sort|out-string|out-host|out-null|out-file|format-list|format-table|fl|ft|foreach-object|%|where-object|\?|convertto-json|tee-object|get-member|measure-object|head|tail|less|more|cat|grep|findstr|sls|select-string|tr|cut|wc|ft)\b/i;

/**
 * The part of a shell command that decides its result: the first statement,
 * without a `$x =` assignment, a `cmd /c` wrapper, quotes, redirections or
 * trailing filter stages, in lower case with single spaces.
 * @param command - the command as the model wrote it.
 * @returns the core command.
 */
export function coreCommand(command: string): string {
  const statements = command.split(/;|&&|\|\||\r?\n/).map((part) => part.trim()).filter((part) => part !== '');
  let first = statements[0] ?? '';
  first = first.replace(/^\$[\w:]+\s*=\s*/, '').replace(/^\(\s*/, '');
  const unwrapped = /^(?:cmd(?:\.exe)?\s+\/[ck]|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-c(?:ommand)?)\s+(.*)$/i.exec(first);
  if (unwrapped) first = unwrapped[1]!;
  first = first.replace(/["'`]/g, '');
  const stages = first.split('|').map((stage) => stage.trim());
  while (stages.length > 1 && FILTER.test(stages[stages.length - 1]!)) stages.pop();
  return stages
    .join(' | ')
    .replace(/\d?>&\d/g, ' ')
    .replace(/\*?\d?>>?\s*\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Catches a model that keeps rerunning one command in new forms, or keeps getting one result. */
export class NearRepeatGuard {
  private readonly counts = new Map<string, number>();
  private lastOutput: string | null = null;
  private sameOutput = 0;

  /**
   * Record one shell call and its result text.
   * @returns 'ok', or the warning to add to the result, or 'fail' (stop as stuck).
   */
  record(command: string, output: string): 'ok' | 'fail' | { warn: string } {
    const core = coreCommand(command);
    const count = (this.counts.get(core) ?? 0) + 1;
    this.counts.set(core, count);
    this.sameOutput = output === this.lastOutput ? this.sameOutput + 1 : 1;
    this.lastOutput = output;
    if (count >= NEAR_REPEAT_FAIL || this.sameOutput >= SAME_OUTPUT_FAIL) return 'fail';
    if (count === NEAR_REPEAT_WARN) return { warn: NEAR_REPEAT_WARNING };
    if (this.sameOutput === SAME_OUTPUT_WARN) return { warn: SAME_OUTPUT_WARNING };
    return 'ok';
  }

  /** A file changed: earlier results may differ now. */
  reset(): void {
    this.counts.clear();
    this.lastOutput = null;
    this.sameOutput = 0;
  }
}
