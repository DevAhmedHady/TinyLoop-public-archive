/**
 * Plan files (plan §6.2, TaskPlans/M2.md T2.1). Validation reports the YAML
 * path and line of every problem so Claude can fix the plan quickly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isMap, isSeq, LineCounter, parseDocument, type Node as YamlNode } from 'yaml';

export type OnFail = 'stop' | 'skip';

export interface Defaults {
  max_turns: number;
  token_budget: number;
  repair_attempts: number;
  on_fail: OnFail;
  wall_clock_s: number;
  verify_timeout_s: number;
}

export interface Step {
  id: string;
  title: string;
  instructions: string;
  read_first: string[];
  allowed_paths: string[];
  verify: string[];
  depends_on: string[];
  max_turns: number;
  token_budget: number;
  wall_clock_s: number;
}

export interface Plan {
  plan: string;
  /** Absolute path of the target repository. */
  repo: string;
  defaults: Defaults;
  steps: Step[];
  file: string;
}

export const DEFAULTS: Defaults = {
  max_turns: 25,
  token_budget: 24000,
  repair_attempts: 2,
  on_fail: 'stop',
  wall_clock_s: 900,
  verify_timeout_s: 300,
};

export interface Issue {
  level: 'error' | 'warning';
  where: string;
  message: string;
  line?: number | undefined;
}

export interface LoadResult {
  plan: Plan | null;
  issues: Issue[];
}

const VAGUE = /\b(investigate|explore|figure out|as needed|look around)\b/i;

export function loadPlan(file: string): LoadResult {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) return { plan: null, issues: [{ level: 'error', where: file, message: 'plan file not found' }] };
  return parsePlan(fs.readFileSync(abs, 'utf8'), abs);
}

export function parsePlan(text: string, file: string): LoadResult {
  const issues: Issue[] = [];
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  for (const e of doc.errors) issues.push({ level: 'error', where: 'yaml', message: e.message, line: e.linePos?.[0]?.line });
  if (issues.length > 0) return { plan: null, issues };

  const lineOf = (node: unknown): number | undefined => {
    const r = (node as YamlNode | undefined)?.range;
    return r ? lc.linePos(r[0]).line : undefined;
  };
  const err = (where: string, message: string, node?: unknown): void => {
    const line = lineOf(node);
    issues.push(line === undefined ? { level: 'error', where, message } : { level: 'error', where, message, line });
  };
  const warn = (where: string, message: string, node?: unknown): void => {
    const line = lineOf(node);
    issues.push(line === undefined ? { level: 'warning', where, message } : { level: 'warning', where, message, line });
  };

  const root = doc.contents;
  if (!isMap(root)) {
    err('plan', 'top level must be a mapping');
    return { plan: null, issues };
  }
  const top = doc.toJS() as Record<string, unknown>;
  const allowedTop = ['plan', 'repo', 'defaults', 'steps'];
  for (const k of Object.keys(top)) if (!allowedTop.includes(k)) err(k, `unknown key "${k}"`, root.get(k, true));

  const name = top['plan'];
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) {
    err('plan', 'must be lowercase letters, digits and dashes, at most 41 characters', root.get('plan', true));
  }

  const repoRaw = top['repo'] ?? '.';
  const repo = typeof repoRaw === 'string' ? path.resolve(path.dirname(file), repoRaw) : '';
  if (typeof repoRaw !== 'string') err('repo', 'must be a path', root.get('repo', true));
  else if (!fs.existsSync(path.join(repo, '.git'))) err('repo', `not a git repository: ${repo}`, root.get('repo', true));

  const defaults: Defaults = { ...DEFAULTS };
  const dRaw = top['defaults'];
  const dNode = root.get('defaults', true);
  if (dRaw !== undefined) {
    if (typeof dRaw !== 'object' || dRaw === null || Array.isArray(dRaw)) err('defaults', 'must be a mapping', dNode);
    else {
      for (const [k, v] of Object.entries(dRaw)) {
        const node = isMap(dNode) ? dNode.get(k, true) : undefined;
        if (!(k in DEFAULTS)) err(`defaults.${k}`, `unknown key "${k}"`, node);
        else if (k === 'on_fail') {
          if (v !== 'stop' && v !== 'skip') err('defaults.on_fail', 'must be stop or skip', node);
          else defaults.on_fail = v;
        } else if (typeof v !== 'number' || !Number.isInteger(v) || v < (k === 'repair_attempts' ? 0 : 1)) {
          err(`defaults.${k}`, 'must be a positive integer', node);
        } else (defaults as unknown as Record<string, number>)[k] = v;
      }
    }
  }

  const steps: Step[] = [];
  const stepsNode = root.get('steps', true);
  const stepsRaw = top['steps'];
  if (!Array.isArray(stepsRaw) || stepsRaw.length === 0) err('steps', 'at least one step is required', stepsNode);
  const seen = new Set<string>();
  const stepKeys = ['id', 'title', 'instructions', 'read_first', 'allowed_paths', 'verify', 'depends_on', 'max_turns', 'token_budget', 'wall_clock_s'];
  (Array.isArray(stepsRaw) ? stepsRaw : []).forEach((raw: unknown, i) => {
    const node = isSeq(stepsNode) ? stepsNode.get(i, true) : undefined;
    const at = (k: string): unknown => (isMap(node) ? node.get(k, true) : node);
    const w = `steps[${i}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      err(w, 'must be a mapping', node);
      return;
    }
    const s = raw as Record<string, unknown>;
    for (const k of Object.keys(s)) if (!stepKeys.includes(k)) err(`${w}.${k}`, `unknown key "${k}"`, at(k));
    const id = s['id'];
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(id)) err(`${w}.id`, 'must be letters, digits and dashes', at('id'));
    else if (seen.has(id)) err(`${w}.id`, `duplicate step id "${id}"`, at('id'));
    const strList = (k: string, required: boolean): string[] => {
      const v = s[k];
      if (v === undefined) {
        if (required) err(`${w}.${k}`, 'is required', node);
        return [];
      }
      const list = typeof v === 'string' ? [v] : v;
      if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.trim() !== '')) {
        err(`${w}.${k}`, 'must be a list of non-empty strings', at(k));
        return [];
      }
      if (required && list.length === 0) err(`${w}.${k}`, 'needs at least one entry', at(k));
      return list as string[];
    };
    const title = s['title'];
    if (typeof title !== 'string' || title.trim() === '') err(`${w}.title`, 'is required', at('title'));
    const instructions = s['instructions'];
    if (typeof instructions !== 'string' || instructions.trim() === '') err(`${w}.instructions`, 'is required', at('instructions'));
    const verify = strList('verify', true);
    const allowed = strList('allowed_paths', true);
    const readFirst = strList('read_first', false);
    const deps = strList('depends_on', false);
    for (const d of deps) if (!seen.has(d)) err(`${w}.depends_on`, `"${d}" is not an earlier step`, at('depends_on'));
    const num = (k: 'max_turns' | 'token_budget' | 'wall_clock_s'): number => {
      const v = s[k];
      if (v === undefined) return defaults[k];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
        err(`${w}.${k}`, 'must be a positive integer', at(k));
        return defaults[k];
      }
      return v;
    };
    if (typeof instructions === 'string') {
      if (VAGUE.test(instructions)) warn(`${w}.instructions`, 'sounds open-ended; name exact files, symbols and changes', at('instructions'));
      if (instructions.length > 2000) warn(`${w}.instructions`, `is ${instructions.length} characters; consider splitting the step`, at('instructions'));
    }
    if (allowed.length > 8) warn(`${w}.allowed_paths`, `${allowed.length} entries; a step should touch a few files`, at('allowed_paths'));
    if (repo) for (const r of readFirst) if (!fs.existsSync(path.join(repo, r))) warn(`${w}.read_first`, `"${r}" does not exist yet`, at('read_first'));
    if (typeof id === 'string') seen.add(id);
    steps.push({
      id: String(id),
      title: String(title ?? ''),
      instructions: String(instructions ?? ''),
      read_first: readFirst,
      allowed_paths: allowed,
      verify,
      depends_on: deps,
      max_turns: num('max_turns'),
      token_budget: num('token_budget'),
      wall_clock_s: num('wall_clock_s'),
    });
  });

  const hasErrors = issues.some((x) => x.level === 'error');
  return { plan: hasErrors ? null : { plan: String(name), repo, defaults, steps, file }, issues };
}

export function formatIssues(issues: Issue[]): string {
  return issues.map((i) => `${i.level}: ${i.where}${i.line ? ` (line ${i.line})` : ''}: ${i.message}`).join('\n');
}
