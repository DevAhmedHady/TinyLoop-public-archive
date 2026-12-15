import type { Config } from '../config.js';

export interface TodoItem {
  title: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface AskUserQuestion {
  id: string;
  question: string;
  header?: string;
  options?: { label: string; description?: string }[];
  multiSelect?: boolean;
}

export interface AskUserAnswer {
  id: string;
  selected: string[];
  custom?: string;
}

export interface ToolContext {
  /** Absolute working directory; tools never touch files outside it. */
  workdir: string;
  /** Where full outputs of truncated results are written (`<runDir>/out/`). */
  runDir: string;
  config: Config;
  signal: AbortSignal;
  /** Files read in this conversation (normalised absolute paths). */
  readFiles: Set<string>;
  /** Label for spill files, e.g. `t3-c1`. */
  callLabel: string;
  /** Live pieces of a running command's output, for display only; the model still gets the capped result. */
  onOutput?: (text: string) => void;
  /** Session checklist mutated by the `todo` tool. */
  todos?: TodoItem[];
  /** Delegate a focused sub-task to an isolated child session when sub-agents are enabled. */
  runSubagent?: (task: string, readonly: boolean) => Promise<string>;
  /** Start a separate chat (sub-session) with a brief; returns a line describing it. Absent in the CLI. */
  startSession?: (title: string, task: string) => Promise<string>;
  /** Ask the user interactive multiple-choice questions and wait for answers. */
  askUser?: (questions: readonly AskUserQuestion[], signal: AbortSignal) => Promise<AskUserAnswer[]>;
}

export interface ToolResult {
  text: string;
  isError: boolean;
  /** Path of the spill file when output was truncated. */
  spillFile?: string;
  /** True when the tool changed files (used by the no-progress guard). */
  mutated?: boolean;
}

export type Args = Record<string, unknown>;

export interface Tool {
  name: string;
  run(args: Args, ctx: ToolContext): Promise<ToolResult>;
}

export class ToolArgError extends Error {}

export function str(args: Args, key: string, required = true): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) {
    if (required) throw new ToolArgError(`missing required parameter "${key}"`);
    return undefined;
  }
  if (typeof v !== 'string') throw new ToolArgError(`parameter "${key}" must be a string`);
  return v;
}

export function int(args: Args, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new ToolArgError(`parameter "${key}" must be an integer`);
  return n;
}

export function bool(args: Args, key: string): boolean | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (typeof v !== 'boolean') throw new ToolArgError(`parameter "${key}" must be true or false`);
  return v;
}

export const ok = (text: string, extra: Partial<ToolResult> = {}): ToolResult => ({ text, isError: false, ...extra });
export const fail = (text: string): ToolResult => ({ text, isError: true });
