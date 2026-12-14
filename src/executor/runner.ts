/**
 * Plan executor (plan §6.3, TaskPlans/M2.md T2.3–T2.7, M4.md T4.2).
 * One fresh conversation per step; the executor verifies, commits or resets,
 * and writes the status log Claude reads to re-plan.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { Backend, BackendSession } from '../backends/types.js';
import { commitStep, discardStep } from './checkpoint.js';
import { buildFirstMessage, readAgentsMd } from './first-message.js';
import { branchExists, git, GitError, head, isAncestor, resetHard, statusLines } from './git.js';
import type { Plan, Step } from './plan.js';
import { appendStatus, readAllRuns, writeStatusMd, type StatusRecord, type StepResult } from './status.js';
import { checkStep, type CheckResult } from './verify.js';

export const EXIT_OK = 0;
export const EXIT_STEP_FAILED = 2;
export const EXIT_INFRA = 3;
export const NEEDS_CLAUDE_AFTER = 2;

export interface RunOptions {
  plan: Plan;
  config: Config;
  backend: Backend;
  /** Start at this step id (earlier steps must already be ok, or are skipped). */
  from?: string;
  /** Run only this step. */
  only?: string;
  signal?: AbortSignal;
  log?: (line: string) => void;
  now?: () => Date;
}

export interface RunSummary {
  exitCode: number;
  runId: string;
  runDir: string;
  worktree: string;
  records: StatusRecord[];
}

function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Make `.tinyloop/` invisible to git in the target repository. */
export function excludeTinyloop(repo: string): void {
  const info = path.join(repo, '.git', 'info');
  const file = path.join(info, 'exclude');
  fs.mkdirSync(info, { recursive: true });
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!text.split(/\r?\n/).includes('.tinyloop/')) fs.appendFileSync(file, `${text.endsWith('\n') || text === '' ? '' : '\n'}.tinyloop/\n`);
}

export async function prepareWorktree(repo: string, plan: string, log: (l: string) => void): Promise<{ worktree: string; branch: string }> {
  const branch = `tinyloop/${plan}`;
  const worktree = path.join(repo, '.tinyloop', 'worktrees', plan);
  if (fs.existsSync(path.join(worktree, '.git'))) {
    log(`reusing worktree ${worktree}`);
    const dirty = await statusLines(worktree);
    if (dirty.length > 0) {
      log(`worktree had ${dirty.length} uncommitted changes from an interrupted step; resetting them`);
      await resetHard(worktree, 'HEAD');
    }
    return { worktree, branch };
  }
  await git(repo, ['worktree', 'prune']);
  fs.mkdirSync(path.dirname(worktree), { recursive: true });
  if (await branchExists(repo, branch)) await git(repo, ['worktree', 'add', '--quiet', worktree, branch]);
  else await git(repo, ['worktree', 'add', '--quiet', '-b', branch, worktree, 'HEAD']);
  log(`created worktree ${worktree} on ${branch}`);
  return { worktree, branch };
}

function emptyRecord(base: { runId: string; plan: string; backend: string; prefix: string | null }, step: Step, result: StepResult): StatusRecord {
  return {
    run_id: base.runId,
    plan: base.plan,
    step: step.id,
    title: step.title,
    result,
    backend: base.backend,
    repairs: 0,
    turns: 0,
    prompt_tokens: 0,
    cached_tokens: 0,
    completion_tokens: 0,
    seconds: 0,
    files_changed: [],
    verify: [],
    commit: null,
    final_message: '',
    prefix_sha256: base.prefix,
    error: null,
    failed_patch: null,
    verify_tail: null,
    outside_paths: [],
    time: new Date().toISOString(),
  };
}

export async function runPlan(opts: RunOptions): Promise<RunSummary> {
  const { plan, backend } = opts;
  const log = opts.log ?? ((l: string) => console.error(l));
  const now = opts.now ?? (() => new Date());
  const repo = plan.repo;
  const runId = `${stamp(now())}-${plan.plan}`;
  const runDir = path.join(repo, '.tinyloop', 'runs', runId);
  const summary: RunSummary = { exitCode: EXIT_OK, runId, runDir, worktree: '', records: [] };

  try {
    excludeTinyloop(repo);
    const dirty = await statusLines(repo);
    if (dirty.length > 0) {
      log(`target repository has uncommitted changes; commit or stash them first:\n${dirty.slice(0, 10).join('\n')}`);
      summary.exitCode = EXIT_INFRA;
      return summary;
    }
    const history = readAllRuns(repo, plan.plan);
    const { worktree, branch } = await prepareWorktree(repo, plan.plan, log);
    summary.worktree = worktree;
    fs.mkdirSync(runDir, { recursive: true });
    const meta = { plan: plan.plan, runId, branch, worktree, backend: backend.name };
    const base = { runId, plan: plan.plan, backend: backend.name, prefix: backend.prefixSha256 };

    const okThisRun = new Map<string, StatusRecord>();
    const finalNotes = new Map<string, string>();
    for (const r of history) if (r.result === 'ok') finalNotes.set(r.step, r.final_message);

    let steps = plan.steps;
    if (opts.only) steps = steps.filter((s) => s.id === opts.only);
    else if (opts.from) {
      const i = steps.findIndex((s) => s.id === opts.from);
      if (i === -1) throw new Error(`no step "${opts.from}" in the plan`);
      steps = steps.slice(i);
    }
    if (steps.length === 0) throw new Error(`no step "${opts.only}" in the plan`);

    const done = new Set<string>();
    // Steps before --from (or other than --only) count as done when an earlier run committed them.
    for (const r of history) {
      if (r.result === 'ok' && (r.commit === null || (await isAncestor(worktree, r.commit, 'HEAD')))) done.add(r.step);
    }

    for (const step of steps) {
      if (opts.signal?.aborted) break;
      const latest = [...history].reverse().find((r) => r.step === step.id);
      if (latest?.result === 'ok' && done.has(step.id) && !opts.only) {
        log(`${step.id}: already ok in an earlier run; skipping`);
        continue;
      }
      const failedRuns = new Set(history.filter((r) => r.step === step.id && r.result !== 'ok' && r.result !== 'skipped_dependency' && r.result !== 'interrupted').map((r) => r.run_id));
      if (failedRuns.size >= NEEDS_CLAUDE_AFTER) {
        const rec = { ...emptyRecord(base, step, 'needs_claude'), error: `failed in ${failedRuns.size} earlier runs; fix the plan step before retrying` };
        appendStatus(runDir, rec);
        summary.records.push(rec);
        log(`${step.id}: needs_claude (failed in ${failedRuns.size} runs)`);
        summary.exitCode = EXIT_STEP_FAILED;
        break;
      }
      const missing = step.depends_on.filter((d) => !done.has(d) && !okThisRun.has(d));
      if (missing.length > 0) {
        const rec = { ...emptyRecord(base, step, 'skipped_dependency'), error: `dependencies not ok: ${missing.join(', ')}` };
        appendStatus(runDir, rec);
        summary.records.push(rec);
        log(`${step.id}: skipped, dependencies not ok: ${missing.join(', ')}`);
        summary.exitCode = EXIT_STEP_FAILED;
        continue;
      }

      log(`${step.id}: ${step.title}`);
      const rec = await runStep(opts, step, worktree, runDir, base, finalNotes);
      appendStatus(runDir, rec);
      summary.records.push(rec);
      writeStatusMd(runDir, meta);
      log(`${step.id}: ${rec.result}${rec.commit ? ` ${rec.commit.slice(0, 10)}` : ''} (${rec.turns} turns, ${Math.round(rec.seconds)} s)`);
      if (rec.result === 'ok') {
        okThisRun.set(step.id, rec);
        done.add(step.id);
        finalNotes.set(step.id, rec.final_message);
        continue;
      }
      summary.exitCode = EXIT_STEP_FAILED;
      if (rec.result === 'interrupted' || rec.result === 'infra_error' || plan.defaults.on_fail === 'stop') break;
    }
    writeStatusMd(runDir, meta);
    if (opts.signal?.aborted && summary.exitCode === EXIT_OK) summary.exitCode = EXIT_STEP_FAILED;
    return summary;
  } catch (err) {
    log(`infrastructure error: ${err instanceof Error ? err.message : String(err)}`);
    summary.exitCode = EXIT_INFRA;
    return summary;
  }
}

async function runStep(
  opts: RunOptions,
  step: Step,
  worktree: string,
  runDir: string,
  base: { runId: string; plan: string; backend: string; prefix: string | null },
  notes: Map<string, string>,
): Promise<StatusRecord> {
  const { plan, config, backend } = opts;
  const started = Date.now();
  const rec = emptyRecord(base, step, 'model_error');
  const startHead = await head(worktree);
  const limits = { maxTurns: step.max_turns, tokenBudget: step.token_budget, wallClockS: step.wall_clock_s };
  const message = buildFirstMessage(
    step,
    worktree,
    step.depends_on.map((d) => ({ id: d, text: notes.get(d) ?? '' })),
    config.agentsMd ? readAgentsMd(worktree) : null,
  );
  const transcriptFile = path.join(runDir, `step-${step.id}.jsonl`);
  let session: BackendSession | null = null;
  let check: CheckResult | null = null;
  const totals = { prompt: 0, cached: 0, completion: 0, turns: 0 };
  const add = (s: BackendSession, prev: BackendSession | null): void => {
    // A continued builtin session reports cumulative totals; a fresh external one does not.
    const p = prev && s.continue ? prev : null;
    totals.prompt += s.totals.prompt - (p?.totals.prompt ?? 0);
    totals.cached += s.totals.cached - (p?.totals.cached ?? 0);
    totals.completion += s.totals.completion - (p?.totals.completion ?? 0);
    totals.turns += s.turns - (p?.turns ?? 0);
  };
  try {
    const input = { firstUserMessage: message, workdir: worktree, runDir, transcriptFile, limits };
    session = await backend.start(opts.signal ? { ...input, signal: opts.signal } : input);
    add(session, null);
    let repairs = 0;
    for (;;) {
      if (opts.signal?.aborted) break;
      if (session.result !== 'final') break;
      check = await checkStep(config, worktree, step.verify, step.allowed_paths, plan.defaults.verify_timeout_s, opts.signal);
      if (check.ok || repairs >= plan.defaults.repair_attempts) break;
      repairs++;
      rec.repairs = repairs;
      const prev: BackendSession = session;
      if (prev.continue) session = await prev.continue(check.feedback, limits, opts.signal);
      else {
        const retry = { firstUserMessage: `${message}\n\nA previous attempt failed:\n${check.feedback}`, workdir: worktree, runDir, transcriptFile: transcriptFile.replace(/\.jsonl$/, `.repair${repairs}.jsonl`), limits };
        session = await backend.start(opts.signal ? { ...retry, signal: opts.signal } : retry);
      }
      add(session, prev);
    }
  } catch (err) {
    rec.result = err instanceof GitError ? 'infra_error' : 'model_error';
    rec.error = err instanceof Error ? err.message : String(err);
  }

  rec.turns = totals.turns;
  rec.prompt_tokens = totals.prompt;
  rec.cached_tokens = totals.cached;
  rec.completion_tokens = totals.completion;
  rec.final_message = (session?.finalText ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);
  if (check) {
    rec.verify = check.verify.map((v) => ({ command: v.command, exit: v.exit, timed_out: v.timedOut }));
    rec.files_changed = check.files;
    rec.outside_paths = check.outside;
  }

  if (rec.error === null) {
    if (opts.signal?.aborted) rec.result = 'interrupted';
    else if (session && session.result !== 'final') {
      rec.result = session.result === 'aborted' ? 'interrupted' : (session.result as StepResult);
      if (session.error) rec.error = session.error;
    } else if (check?.ok) rec.result = 'ok';
    else if (check) rec.result = check.kind === 'scope_violation' ? 'scope_violation' : 'verify_failed';
  }

  try {
    if (rec.result === 'ok') {
      rec.commit = await commitStep(worktree, plan.plan, step.id, step.title, base.runId);
    } else {
      const failedVerify = check?.verify.find((v) => v.exit !== 0);
      rec.verify_tail = failedVerify?.tail ?? null;
      rec.failed_patch = await discardStep(worktree, startHead, path.join(runDir, `step-${step.id}.failed.patch`));
    }
  } catch (err) {
    rec.result = 'infra_error';
    rec.error = err instanceof Error ? err.message : String(err);
  }
  rec.seconds = (Date.now() - started) / 1000;
  rec.time = new Date().toISOString();
  return rec;
}
