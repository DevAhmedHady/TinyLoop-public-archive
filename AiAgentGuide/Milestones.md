# Milestones — lean harness execution tracker

Source plan: `LeanHarnessPlan.md` (section numbers below point into it). This file is the single place that says what to work on next and what is done.

## NEXT TASK

**Blocked on the developer: free NInfer's Host tier, then re-run T1.8** (`node bench/acceptance/m1.mjs`), then T3.4, T3.3, T4.5 and the T0.5 baseline runs (pi is installed and its command works). Done 2026-12-14: T0.4, T2.7, T4.3; pi startup measured. Release 0.1.0 built locally (`CHANGELOG.md`, tag `v0.1.0`, `dist/`). T1.8 failed only on cache share because the server's 6 GiB Host tier was full of sessions restored from the context store (`NInferNotes.md`, first section); cache numbers measured before that is fixed are not meaningful. On this machine run .NET fixtures with `DOTNET_ROLL_FORWARD=Major` (only .NET 10 is installed). Scripts: `bench/README.md`.

## How to use this file

- **Each task has a detailed plan** (goal, files, steps, acceptance) in `TaskPlans/M<n>.md` under a `## <ID>` heading; read `TaskPlans/README.md` once for shared conventions. Status stays here only.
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

Done when: `AiAgentGuide/NInferNotes.md` is written and pi's numbers on this machine are recorded.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T0.1 | Scaffold the repo: Node 22, TypeScript, `yaml` dependency, `NOTICE`, git init, layout from Appendix B | D1, D2 | done | 2026-12-14: scaffold at repo root (repo already under git); `npm install` + `tsc` clean. Reviewed 2026-12-14: OK; `PROMPT.md`/`PLAN_FORMAT.md` reset to stubs (their draft content contradicted §6.2), `bench/README.md` refs fixed; `@types/node` to be pinned to `^22` in T1.1 |
| T0.2 | Logging proxy on `127.0.0.1:8081` forwarding to `:8080`, byte-faithful; saves every request body and response usage | T0.1 | done | 2026-12-14: `bench/proxy/proxy.mjs` (`npm run proxy`), smoke-tested byte-identical; verified against the live NInfer on `:8080` (model `Qwen4-35B-A3B`, reports `usage` incl. `cached_tokens` without `stream_options`). Reviewed 2026-12-14: fixed overlapping requests being logged under the wrong `seq` (reproduced, then verified fixed); added `firstByteMs`/`totalMs` and true byte sizes |
| T0.3 | Analysis script: prefix hash per request, byte-prefix check against the previous request, body size, server token counts | T0.2 | done | 2026-12-14: `bench/proxy/analyze.mjs`; append-only check compares previous `messages` bytes minus closing `]`; exit 0/1/2 = stable/diverged/bad-input; smoke-tested both paths. Reviewed 2026-12-14: added `prefixSha256` (tools + first message) and `prefixHashes`, timing columns, UTF-8 byte offsets; raw values now exclude the leading `:`; re-tested append and divergence |
| T0.4 | NInfer probe: `stream_options.include_usage`, cached-token reporting, tool-call shape (good and malformed), accepted thinking switch, checkpoint timing and eviction, second-lane interference; write `AiAgentGuide/NInferNotes.md` | T0.2 | done | 2026-12-14: `NInferNotes.md`. usage needs `include_usage` (last chunk); `cached_tokens` reported; both thinking switches work, default ON; one call per turn, `arguments` string, text-format calls occur. Cache turns 2–3: 99.4% / 99.9%. **Host tier full of restored sessions → many misses (`no Host room`)**; replay-reasoning question not determinable until the tier is freed. 6 raw tool responses saved (3 structured). Config defaults unchanged |
| T0.5 | pi baseline: install pi, find its non-interactive flags, run 3 tasks through the proxy, record tokens and time | T0.3 | doing | 2026-12-14: `@earendil-works/pi-coding-agent` 1.10.0 installed in `bench/baseline/pi` (local, git-ignored); command and config in `bench/baseline/pi/README.md`, wrapper `run-pi.mjs`, `suite.config.yaml`. Startup: pi 1,584 vs TinyLoop 950 tokens; pi prefix byte-stable (5-call run, 1 hash). Remaining: the 3 × 3 baseline after the Host tier is freed |
| T0.6 | Optional: dsh lean-profile baseline (Appendix A) | T0.3 | todo | Not started (optional; needs Node 24, pnpm 11 and a separate dsh clone). Recommend `dropped` unless wanted |
| G1 | Gate 1: does pi already meet the acceptance numbers? If yes, M1 shrinks to a pi adapter | T0.4, T0.5 | todo | Developer decides. Note: M1 was built ahead of this gate at the developer's request (2026-12-14); pi numbers can still change the default back end |

## M1 — Core harness (3 to 4 days, §3.1, §3.2, §5)

Done when: the startup, "OK" and prefix-stability tests in §7.3 pass.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T1.1 | Frozen prefix: system prompt and 6 tool schemas built once, SHA-256 logged; `PROMPT.md` | G1 | done | 2026-12-14: `src/prefix.ts` (literal JSON, hash b86f1d3f…), `src/config.ts`, generated `PROMPT.md` (`npm run prompt-md`); 2,866-byte first request; `@types/node` pinned to ^22 and `types: [node]` added to tsconfig (TS 6 no longer auto-loads them). Run `npm install` once on Windows |
| T1.2 | Streaming chat-completions client: append-only body of stored strings, tool-call arguments replayed verbatim, prefix assertion before every request | T1.1 | done | 2026-12-14: `src/provider/chat.ts`, `sse.ts`; append-only body with assertion, verbatim argument replay, connection-only retry; unit-tested with a fake server |
| T1.3 | Tools `read`, `write`, `edit` with CRLF and BOM preserved | T1.1 | done | 2026-12-14: read/write/edit with CRLF+BOM preservation and workdir confinement; tests incl. CRLF round trip |
| T1.4 | Tools `grep`, `glob` over ripgrep; `shell` (PowerShell, fresh process, timeout) | T1.1 | done | 2026-12-14: grep/glob over rg, shell via PowerShell `-EncodedCommand`, fresh process, timeout and tree kill |
| T1.5 | Output caps at creation and spill to `out/` (copy `packages/util/output-retention` under MIT) | T1.3, T1.4 | done | 2026-12-14: `src/tools/cap.ts` written for TinyLoop instead of copying dsh `output-retention` (only head/tail windows were needed); spill to `out/`, 7,000-char global cap |
| T1.6 | Loop under turn, token and time limits; JSONL transcript | T1.2, T1.5 | done | 2026-12-14: `src/loop.ts`, `src/transcript.ts`; limits, ≤4 calls/turn, user-role notes only |
| T1.7 | CLI: `tinyloop chat`, `tinyloop dump-request` | T1.6 | done | 2026-12-14: `tinyloop chat`, `dump-request`, `--version`; usage in `TINYLOOP.md` |
| T1.8 | Acceptance: startup ≤ 1,500 tokens (target 900), "OK" cost, 20-turn prefix stability, ≥ 95% cache reuse from turn 2 | T1.7 | blocked | 2026-12-14 (`bench/results/m1-acceptance-2026-12-14T12-52-12.md`): PASS startup 864 tokens, "OK" 866 total, 20 turns/44 requests append-only with 1 prefix hash. FAIL cache: 36 of 44 requests < 95% (lowest 0%, total 74% cached), TTFT > 1 s on 7 (max 1.34 s). Cause is server-side: Host tier full of restored sessions, log `no Host room for this request's endpoint` (NInferNotes.md); when a checkpoint was kept, requests 38–44 hit 98–99.5% at 100–230 ms. Re-run after the developer frees the Host tier |

## M2 — Plan executor (3 to 4 days, §6)

Done when: a 10-step plan runs unattended on a fixture repository.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T2.1 | Plan schema, parser and `tinyloop check`; `PLAN_FORMAT.md` for Claude | T1.6 | done | 2026-12-14: `src/executor/plan.ts` (line-numbered errors, warnings), glob matcher, `tinyloop check`, real `PLAN_FORMAT.md` |
| T2.2 | Deterministic first-message builder | T2.1 | done | 2026-12-14: `src/executor/first-message.ts`, deterministic, 600-char notes |
| T2.3 | Step runner: clean-tree pre-check, `tinyloop/<plan>` branch, git worktree | T2.2 | done | 2026-12-14: worktree `.tinyloop/worktrees/<plan>` on `tinyloop/<plan>`, `.tinyloop/` added to `.git/info/exclude`, dirty repo refused |
| T2.4 | Executor-run verify, scope check against `allowed_paths`, repair loop | T2.3 | done | 2026-12-14: `src/executor/verify.ts`: scope check, executor-run verify, repair turns in the same conversation |
| T2.5 | Commit on success; `.failed.patch` and reset on failure | T2.4 | done | 2026-12-14: `src/executor/checkpoint.ts`: commit per ok step; `.failed.patch` + reset on failure |
| T2.6 | Status log: `status.jsonl`, `STATUS.md`, per-step transcripts, `out/` | T2.5 | done | 2026-12-14: `src/executor/status.ts`: `status.jsonl`, `STATUS.md` with Needs attention |
| T2.7 | CLI `run`, `--from`, `step`, `status`; resume skips `ok` steps; exit codes 0/2/3 | T2.6 | done | 2026-12-14: live `long-run.mjs 10` (`bench/results/long-run-10-2026-12-14T12-53-48.md`): exit 0, 10/10 ok, 0 repairs, 76 s, 69 calls, prompt 109,612 (cached 60,948, low because of the full Host tier), 1 prefix hash, no orphan processes; branch has seed + 10 commits; re-run skipped all 10 |
| T2.8 | Back-end interface (§6.6) with the built-in loop as default | T2.3 | done | 2026-12-14: `src/backends/types.ts`, `builtin.ts`; runner uses only the interface |

## M3 — Benchmark (2 to 3 days, §7.3)

Done when: the comparison table exists and G2 is decided.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T3.1 | 12 fixture repos (4 .NET, 4 Angular/TS, 4 generic), each with a verify command | — | done | 2026-12-14: 12 fixtures + `ok` + `long-run` (plan-10/plan-50) in `bench/fixtures/`; `validate.mjs`: all 12 fail on seed and pass with the solution (.NET 8.0.134, Node 22) |
| T3.2 | pi and dsh back-end adapters | T2.8, T0.5 | doing | 2026-12-14: pi half done: `--backend pi` works through `bench/baseline/pi/run-pi.mjs` (ok and ts-fix-test solved). dsh command line still a placeholder (T0.6) |
| T3.3 | Suite runner (3 runs per task) and report: solved rate, tokens per solved task, calls, wall time, prefill seconds | T3.1, T3.2 | doing | 2026-12-14: `bench/suite/run.mjs` + `report.mjs` done, smoke-tested with a fake server. Remaining: the real 12 × 3 runs |
| T3.4 | Cross-step prefix reuse and lane-interference tests | T2.7 | doing | 2026-12-14: `bench/acceptance/m3-cache.mjs` done. Remaining: live run |
| G2 | Gate 2: go or no-go on the custom loop versus pi | T3.3 | todo | Developer decides after T3.3 |

## M4 — Hardening (2 to 3 days, §5.3, §6.5)

Done when: the 50-step run completes unattended.

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| T4.1 | Tool-call repair, text fallback, unknown-tool error, `length` and empty-turn handling | T1.6 | done | 2026-12-14: `src/provider/toolcalls.ts` + loop handling (§5.3 items 1–8). A test also replays any `bench/probe/out/*-tools.json` once T0.4 saves them |
| T4.2 | Guards: repeat call (warn 3, fail 5), no progress (8 turns), `needs_claude` after 2 failures | T2.7 | done | 2026-12-14: `src/guards.ts` (repeat 3/5, no progress 8 turns → `stuck`), `needs_claude` after 2 failed runs |
| T4.3 | Windows: process-tree kill, timeouts, PowerShell quoting, long paths | T1.4 | done | 2026-12-14: tree kill (taskkill /T), exit cleanup, `-EncodedCommand`, UTF-8 preamble, `core.longpaths`. `npm test` on Windows (Node 26.13): 44/44 after fixing two test-only bugs (file URL for `import()` in `prefix.test.ts`; `realpathSync.native` for 8.3 `%TEMP%` in `tools.test.ts`). Live 10-step run left no orphan processes |
| T4.4 | Shell deny-list | T1.4 | done | 2026-12-14: `src/tools/policy.ts`; also blocks `git commit/rebase/merge/switch` because the executor owns commits |
| T4.5 | 50-step unattended run on a fixture repo | T4.1–T4.4 | todo | Script ready: `node bench/acceptance/long-run.mjs 50` (hours; live server) |

## M5 — Optional (2 to 4 days)

Pick only when the developer asks.

| ID | Task | Status | Notes |
|---|---|---|---|
| T5.1 | Opt-in AGENTS.md loading, capped at 2,000 characters | done | 2026-12-14: `--agents-md` / `agentsMd`, 2,000-char cap, appended to the first user message |
| T5.2 | Compaction for chat mode (§3.2 rule 4) | done | 2026-12-15: Pi-style separate summary request (`cli/src/compaction.ts`), auto before a request past window − 16,384, overflow retry; desktop context ring compacts on click. CLI 81/81. Not yet checked on NInfer |
| T5.3 | `apply_patch` tool (copy `packages/fs/fs-patch`) | todo | Not started (optional; decide after T3.3) |
| T5.4 | MCP at startup | todo | Not started (optional) |
| T5.5 | Anthropic route (§5.4) | todo | Not started (optional) |
| T5.6 | Claude Code command that calls `tinyloop run` and reads `STATUS.md` | done | 2026-12-14: `.claude/commands/tinyloop-plan.md` |
