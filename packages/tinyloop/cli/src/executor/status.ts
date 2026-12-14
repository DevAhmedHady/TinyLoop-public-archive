/** status.jsonl and STATUS.md (plan §6.4, TaskPlans/M2.md T2.6). */
import fs from 'node:fs';
import path from 'node:path';

export type StepResult =
  | 'ok'
  | 'verify_failed'
  | 'scope_violation'
  | 'budget_exceeded'
  | 'max_turns'
  | 'timeout'
  | 'model_error'
  | 'stuck'
  | 'needs_claude'
  | 'skipped_dependency'
  | 'interrupted'
  | 'infra_error';

export interface StatusRecord {
  run_id: string;
  plan: string;
  step: string;
  title: string;
  result: StepResult;
  backend: string;
  repairs: number;
  turns: number;
  prompt_tokens: number;
  cached_tokens: number;
  completion_tokens: number;
  seconds: number;
  files_changed: string[];
  verify: { command: string; exit: number | null; timed_out: boolean }[];
  commit: string | null;
  final_message: string;
  prefix_sha256: string | null;
  error: string | null;
  failed_patch: string | null;
  /** Last verify output of a failing step (60 lines), for STATUS.md. */
  verify_tail: string | null;
  outside_paths: string[];
  time: string;
}

export function appendStatus(runDir: string, rec: StatusRecord): void {
  fs.mkdirSync(runDir, { recursive: true });
  fs.appendFileSync(path.join(runDir, 'status.jsonl'), JSON.stringify(rec) + '\n');
}

export function readStatus(runDir: string): StatusRecord[] {
  const file = path.join(runDir, 'status.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as StatusRecord);
}

/** Every record of every earlier run of this plan, oldest run first. */
export function readAllRuns(repo: string, plan: string): StatusRecord[] {
  const runs = path.join(repo, '.tinyloop', 'runs');
  if (!fs.existsSync(runs)) return [];
  return fs
    .readdirSync(runs)
    .sort()
    .flatMap((d) => readStatus(path.join(runs, d)))
    .filter((r) => r.plan === plan);
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

export function renderStatusMd(meta: { plan: string; runId: string; branch: string; worktree: string; backend: string }, records: StatusRecord[]): string {
  const latest = new Map<string, StatusRecord>();
  for (const r of records) latest.set(r.step, r);
  const rows = [...latest.values()];
  const sum = (k: 'prompt_tokens' | 'cached_tokens' | 'completion_tokens' | 'seconds'): number => rows.reduce((a, r) => a + r[k], 0);
  const okCount = rows.filter((r) => r.result === 'ok').length;
  const out: string[] = [
    `# TinyLoop run ${meta.runId}`,
    '',
    `Plan: \`${meta.plan}\` · branch \`${meta.branch}\` · worktree \`${meta.worktree}\` · back end \`${meta.backend}\``,
    `Steps ok: ${okCount} of ${rows.length} · prompt tokens ${sum('prompt_tokens')} (cached ${sum('cached_tokens')}) · output tokens ${sum('completion_tokens')} · ${Math.round(sum('seconds'))} s`,
    '',
    '| Step | Result | Turns | Repairs | Prompt | Cached | Output | Seconds | Files | Commit | Final message |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    out.push(
      `| ${cell(r.step)} ${cell(r.title)} | ${r.result} | ${r.turns} | ${r.repairs} | ${r.prompt_tokens} | ${r.cached_tokens} | ${r.completion_tokens} | ${Math.round(r.seconds)} | ${r.files_changed.length} | ${r.commit ? r.commit.slice(0, 10) : '-'} | ${cell(r.final_message).slice(0, 120)} |`,
    );
  }
  const attention = rows.filter((r) => r.result !== 'ok');
  if (attention.length > 0) {
    out.push('', '## Needs attention', '');
    for (const r of attention) {
      out.push(`### ${r.step} ${r.title}: ${r.result}`, '');
      if (r.error) out.push(`Error: ${r.error}`, '');
      if (r.outside_paths.length > 0) out.push(`Files outside allowed_paths: ${r.outside_paths.join(', ')}`, '');
      if (r.failed_patch) out.push(`Discarded changes: \`${r.failed_patch}\``, '');
      const failed = r.verify.find((v) => v.exit !== 0);
      if (failed) out.push(`Failing verify: \`${failed.command}\` (exit ${failed.exit}${failed.timed_out ? ', timed out' : ''})`, '');
      if (r.verify_tail) out.push('```', r.verify_tail, '```', '');
      if (r.final_message) out.push(`Model's last message: ${r.final_message}`, '');
    }
  }
  return out.join('\n') + '\n';
}

export function writeStatusMd(runDir: string, meta: Parameters<typeof renderStatusMd>[0]): void {
  fs.writeFileSync(path.join(runDir, 'STATUS.md'), renderStatusMd(meta, readStatus(runDir)));
}
