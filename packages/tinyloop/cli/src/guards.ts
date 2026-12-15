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

  /**
   * A read-only call (read, grep, glob, list, fetch) not seen before is
   * progress too: research reads new things without changing files.
   */
  noteCall(key: string): boolean {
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

/** Near-duplicate shell commands within a recent window: warn, then stop as stuck. */
export const NEAR_REPEAT_WARN = 4;
export const NEAR_REPEAT_FAIL = 6;
/** Number of recent shell calls considered by the near-repeat guard. */
export const NEAR_REPEAT_WINDOW = 8;
/** Consecutive shell calls with the very same non-empty output since the last file change. */
export const SAME_OUTPUT_WARN = 4;
export const SAME_OUTPUT_FAIL = 8;

export const NEAR_REPEAT_WARNING =
  'You have run this command several times in different forms and the result is the same. Changing quoting, redirection or output filters will not change it; try a different approach or answer with what you have.';
export const SAME_OUTPUT_WARNING =
  'Your last shell commands all returned the same output. Running more variations will not help; try a different approach or answer with what you have.';

/** Trailing pipeline stages that only filter or format what the command printed. */
const FILTER = /^(select-object|select|sort-object|sort|out-string|out-host|out-null|out-file|format-list|format-table|fl|ft|foreach-object|%|where-object|\?|convertto-json|tee-object|get-member|measure-object|head|tail|less|more|cat|grep|findstr|sls|select-string|tr|cut|wc|ft)\b/i;

/** Trailing statements that only print a captured variable or exit status. */
const TRAILING_DISPLAY = /^(?:write-host|write-output|echo|printf)\b|^\$[\w:]+$/i;
/** Trailing statements that read back a file written by the preceding statement. */
const TRAILING_READBACK = /^(?:get-content|gc|type|cat)\b/i;
/** Signals that a statement redirected or wrote its output to a file. */
const FILE_WRITE = /\b(?:out-file|tee-object|set-content)\b|(?<![0-9&])>(?!&)/i;
/** Silent exit-0 shell output when a command succeeds with nothing printed. */
const SILENT_SUCCESS = '(no output)\nexit code 0';

function normalizeStatement(statement: string): string {
  let s = statement.replace(/^\$[\w:]+\s*=\s*/, '').replace(/^\(\s*/, '');
  const unwrapped = /^(?:cmd(?:\.exe)?\s+\/[ck]|(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-c(?:ommand)?)\s+(.*)$/i.exec(s);
  if (unwrapped) s = unwrapped[1]!;
  s = s.replace(/["'`]/g, '');
  const stages = s.split('|').map((stage) => stage.trim());
  while (stages.length > 1 && FILTER.test(stages[stages.length - 1]!)) stages.pop();
  return stages
    .join(' | ')
    .replace(/\d?>&\d/g, ' ')
    .replace(/\*?\d?>>?\s*\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The parts of a shell command that decide its result: each statement without
 * `$x =` assignments, `cmd /c` wrappers, quotes, redirections, trailing filter
 * stages, or trailing diagnostic/readback statements, in lower case with single
 * spaces.
 * @param command - the command as the model wrote it.
 * @returns the core command.
 */
export function coreCommand(command: string): string {
  const pairs = command
    .split(/;|&&|\|\||\r?\n/)
    .map((part) => {
      const raw = part.trim();
      return { raw, norm: normalizeStatement(raw) };
    })
    .filter((pair) => pair.norm !== '');
  while (pairs.length > 1) {
    const last = pairs[pairs.length - 1]!.norm;
    const prevRaw = pairs[pairs.length - 2]!.raw;
    if (TRAILING_DISPLAY.test(last) || (TRAILING_READBACK.test(last) && FILE_WRITE.test(prevRaw))) {
      pairs.pop();
      continue;
    }
    break;
  }
  return pairs.map((pair) => pair.norm).join('; ');
}

export type NearRepeatVerdict = 'ok' | { warn: string } | { fail: 'near_repeat' | 'same_output' };

/** Catches a model that keeps rerunning one command in new forms, or keeps getting one result. */
export class NearRepeatGuard {
  private readonly recent: string[] = [];
  private lastOutput: string | null = null;
  private sameOutput = 0;

  /**
   * Record one shell call and its result text.
   * @returns 'ok', a warning to add to the result, or a fail reason (stop as stuck).
   */
  record(command: string, output: string): NearRepeatVerdict {
    const core = coreCommand(command);
    this.recent.push(core);
    if (this.recent.length > NEAR_REPEAT_WINDOW) this.recent.shift();
    let count = 0;
    for (const entry of this.recent) if (entry === core) count++;

    if (output === SILENT_SUCCESS) {
      this.lastOutput = null;
      this.sameOutput = 0;
    } else {
      this.sameOutput = output === this.lastOutput ? this.sameOutput + 1 : 1;
      this.lastOutput = output;
    }

    if (count >= NEAR_REPEAT_FAIL) return { fail: 'near_repeat' };
    if (this.sameOutput >= SAME_OUTPUT_FAIL) return { fail: 'same_output' };
    if (count === NEAR_REPEAT_WARN) return { warn: NEAR_REPEAT_WARNING };
    if (this.sameOutput === SAME_OUTPUT_WARN) return { warn: SAME_OUTPUT_WARNING };
    return 'ok';
  }

  /** A file changed: earlier results may differ now. */
  reset(): void {
    this.recent.length = 0;
    this.lastOutput = null;
    this.sameOutput = 0;
  }
}
