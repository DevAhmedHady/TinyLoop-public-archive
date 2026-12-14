# Milestones — lean harness execution tracker

Source plan: `LeanHarnessPlan.md` (section numbers below point into it). This file is the single place that says what to work on next and what is done.

## NEXT TASK

**T0.4 — NInfer probe** (milestone M0).

## How to use this file

- **"Work on the next task"** means: do the task named under NEXT TASK. If it is `blocked`, ask the developer about the blocker instead of skipping ahead.
- **Starting a task:** set its status to `doing` in the table.
- **Finishing a task:** set it to `done`, add the date and a one-line result (commit, numbers measured, or the file produced) in the Notes column, then move NEXT TASK to the first `todo` task in table order whose dependencies are all `done`.
- **Blocked:** set `blocked` and write the reason in Notes. Never delete a task; mark it `dropped` with a reason.
- **Gates (G1, G2)** are decisions for the developer. Present the numbers and a recommendation; do not decide them alone.
- Code lives at the root of this repository (decided 2026-12-14, superseding the sibling-repo decision). The dsh tree here is reference only.
- Keep this file short: details belong in the plan or in the code, not here.

Status values: `todo` · `doing` · `blocked` · `done` · `dropped`

## Open decisions

| ID | Decision | Options | Recommendation | Status |
|---|---|---|---|---|
| D1 | Language | TypeScript on Node 22 · C# on .NET 8 (§4.4) | TypeScript: the two copied dsh modules and the pi comparison are TS | decided 2026-12-14: TypeScript on Node 22 |
| D2 | Final tool name (CLI, `.tinyloop/` folder, `tinyloop/<plan>` branches) | keep `lean` · another name | decide before T0.1 | decided 2026-12-14: **TinyLoop**; npm package/CLI/folder `tinyloop` (npm names are lowercase) |
| D3 | Code location | new sibling repo · folder inside TinyLoop | — | decided 2026-12-14, revised same day: repo root of this repository |

## M0 — Baseline and NInfer probe (1.5 to 2.5 days, §7.2, §7.4, §8)

Done when: `ninfer-notes.md` is written and pi's numbers on this machine are recorded.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T0.1 | Scaffold the repo: Node 22, TypeScript, `yaml` dependency, `NOTICE`, git init, layout from Appendix B | D1, D2 | done | 2026-12-14: scaffold at repo root (repo already under git); `npm install` + `tsc` clean |
| T0.2 | Logging proxy on `127.0.0.1:8081` forwarding to `:8080`, byte-faithful; saves every request body and response usage | T0.1 | done | 2026-12-14: `bench/proxy/proxy.mjs` (`npm run proxy`), smoke-tested byte-identical; verified against the live NInfer on `:8080` (model `Qwen4-35B-A3B`, reports `usage` incl. `cached_tokens` without `stream_options`) |
| T0.3 | Analysis script: prefix hash per request, byte-prefix check against the previous request, body size, server token counts | T0.2 | done | 2026-12-14: `bench/proxy/analyze.mjs`; append-only check compares previous `messages` bytes minus closing `]`; exit 0/1/2 = stable/diverged/bad-input; smoke-tested both paths |
| T0.4 | NInfer probe: `stream_options.include_usage`, cached-token reporting, tool-call shape (good and malformed), accepted thinking switch, checkpoint timing and eviction, second-lane interference; write `docs/ninfer-notes.md` | T0.2 | todo | Check `pinned Host tier` in the server log first (`AgentHints/NInferHostCacheNeedsFreeRam.md`) |
| T0.5 | pi baseline: install pi, find its non-interactive flags, run 3 tasks through the proxy, record tokens and time | T0.3 | todo | |
| T0.6 | Optional: dsh lean-profile baseline (Appendix A) | T0.3 | todo | Needs Node 24 and pnpm 11 (`AgentHints/DshNeedsNode24AndPnpm11.md`); skippable |
| G1 | Gate 1: does pi already meet the acceptance numbers? If yes, M1 shrinks to a pi adapter | T0.4, T0.5 | todo | Developer decides |

## M1 — Core harness (3 to 4 days, §3.1, §3.2, §5)

Done when: the startup, "OK" and prefix-stability tests in §7.3 pass.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T1.1 | Frozen prefix: system prompt and 6 tool schemas built once, SHA-256 logged; `PROMPT.md` | G1 | todo | |
| T1.2 | Streaming chat-completions client: append-only body of stored strings, tool-call arguments replayed verbatim, prefix assertion before every request | T1.1 | todo | Adjust to `ninfer-notes.md` |
| T1.3 | Tools `read`, `write`, `edit` with CRLF and BOM preserved | T1.1 | todo | |
| T1.4 | Tools `grep`, `glob` over ripgrep; `shell` (PowerShell, fresh process, timeout) | T1.1 | todo | |
| T1.5 | Output caps at creation and spill to `out/` (copy `packages/util/output-retention` under MIT) | T1.3, T1.4 | todo | Caps in §3.2 rule 2 |
| T1.6 | Loop under turn, token and time limits; JSONL transcript | T1.2, T1.5 | todo | |
| T1.7 | CLI: `lean chat`, `lean dump-request` | T1.6 | todo | |
| T1.8 | Acceptance: startup ≤ 1,500 tokens (target 900), "OK" cost, 20-turn prefix stability, ≥ 95% cache reuse from turn 2 | T1.7 | todo | Use NInfer's own counts |

## M2 — Plan executor (3 to 4 days, §6)

Done when: a 10-step plan runs unattended on a fixture repository.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T2.1 | Plan schema, parser and `lean check`; `PLAN_FORMAT.md` for Claude | T1.6 | todo | |
| T2.2 | Deterministic first-message builder | T2.1 | todo | §6.3 step 2 |
| T2.3 | Step runner: clean-tree pre-check, `lean/<plan>` branch, git worktree | T2.2 | todo | |
| T2.4 | Executor-run verify, scope check against `allowed_paths`, repair loop | T2.3 | todo | |
| T2.5 | Commit on success; `.failed.patch` and reset on failure | T2.4 | todo | |
| T2.6 | Status log: `status.jsonl`, `STATUS.md`, per-step transcripts, `out/` | T2.5 | todo | §6.4 |
| T2.7 | CLI `run`, `--from`, `step`, `status`; resume skips `ok` steps; exit codes 0/2/3 | T2.6 | todo | |
| T2.8 | Back-end interface (§6.6) with the built-in loop as default | T2.3 | todo | |

## M3 — Benchmark (2 to 3 days, §7.3)

Done when: the comparison table exists and G2 is decided.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T3.1 | 12 fixture repos (4 .NET, 4 Angular/TS, 4 generic), each with a verify command | — | todo | Can start any time, in parallel with M0 |
| T3.2 | pi and dsh back-end adapters | T2.8, T0.5 | todo | |
| T3.3 | Suite runner (3 runs per task) and report: solved rate, tokens per solved task, calls, wall time, prefill seconds | T3.1, T3.2 | todo | |
| T3.4 | Cross-step prefix reuse and lane-interference tests | T2.7 | todo | |
| G2 | Gate 2: go or no-go on the custom loop versus pi | T3.3 | todo | Developer decides |

## M4 — Hardening (2 to 3 days, §5.3, §6.5)

Done when: the 50-step run completes unattended.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T4.1 | Tool-call repair, text fallback, unknown-tool error, `length` and empty-turn handling | T1.6 | todo | §5.3 items 1–8 |
| T4.2 | Guards: repeat call (warn 3, fail 5), no progress (8 turns), `needs_claude` after 2 failures | T2.7 | todo | |
| T4.3 | Windows: process-tree kill, timeouts, PowerShell quoting, long paths | T1.4 | todo | |
| T4.4 | Shell deny-list | T1.4 | todo | §6.5 |
| T4.5 | 50-step unattended run on a fixture repo | T4.1–T4.4 | todo | |

## M5 — Optional (2 to 4 days)

Pick only when the developer asks.

| ID | Task | Status | Notes |
|---|---|---|---|
| T5.1 | Opt-in AGENTS.md loading, capped at 2,000 characters | todo | |
| T5.2 | Compaction for chat mode (§3.2 rule 4) | todo | |
| T5.3 | `apply_patch` tool (copy `packages/fs/fs-patch`) | todo | |
| T5.4 | MCP at startup | todo | |
| T5.5 | Anthropic route (§5.4) | todo | |
| T5.6 | Claude Code command that calls `lean run` and reads `STATUS.md` | todo | |
