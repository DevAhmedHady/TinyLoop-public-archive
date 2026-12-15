# Changelog — TinyLoop

## 0.2.0 — 2026-12-15

- **Loop guard fixes:** `coreCommand` preserves distinct multi-statement commands, `NearRepeatGuard` uses an 8-call sliding window, silent exit-0 successes no longer false-trigger `same_output`, and stop messages distinguish near-repeat vs same-output stops.
- **Editable blocked commands:** Allowed local git workflows (`commit`, `rebase`, `merge`, `switch`, `checkout -b`, `worktree`, `branch -D`) by default, and made **Settings → Tools & shell → BLOCKED COMMANDS** editable (toggle built-in rules, add/remove custom patterns, reset defaults, persisted to `<dataDir>/policy.json`).
- **Thinking toggle & defaults:** Enabled thinking by default for local, LAN, and NInfer routes, and made the composer **Thinking on/off** chip a clickable persisted toggle.
- **Auto-compact:** Automatically summarizes and compacts conversation history at 80% of `tokenBudget` while preserving the frozen system/tools prefix.
- **Per-day working hours:** Calculates active development hours per calendar day (15-minute idle cutoff, overlapping chats merged, midnight-split) on both the **Projects** screen and the **Session Inspector**.
- **Sidebar cleanup:** Removed the offline NInfer status card from the sidebar footer.

- **Shell on Windows, Linux and macOS:** `shell: auto` (the default) picks Windows PowerShell on Windows, bash on Linux and macOS, and POSIX `sh` where bash is missing; `sh` is a new setting, and `powershell` outside Windows runs `pwsh`. On Windows, `bash` means Git Bash, found next to git, never the WSL launcher in System32. The prompt names the OS and shell in use: each (OS, shell) pair has its own fixed prefix, and Windows PowerShell keeps the original bytes (`PROMPT.md` lists every hash). Output is decoded with one UTF-8 decoder per stream (a character split across two chunks no longer turns into two `�`), ANSI colors are removed, a progress line redrawn with `\r` keeps only its last state, children get `NO_COLOR=1` and, on Linux and macOS without a UTF-8 locale, a UTF-8 `LC_CTYPE`. File tools accept `src\app.ts` on Linux and macOS, and `/c/repo/x` or `/mnt/c/repo/x` on Windows.

## 0.1.0 — 2026-12-14

First local release of the TinyLoop harness (npm package/CLI `tinyloop`). Design: `AiAgentGuide/LeanHarnessPlan.md`; task status: `AiAgentGuide/Milestones.md`; usage: `TINYLOOP.md`.

### What is in it

- **Core harness (M1):** a frozen request prefix (system prompt plus 6 tool schemas, built once, SHA-256 logged, rendered in `PROMPT.md`); a streaming chat-completions client that keeps the body append-only, replays tool-call arguments verbatim and asserts the prefix before every request; tools `read`, `write`, `edit` (CRLF and BOM preserved, confined to the working folder), `grep`, `glob` (ripgrep), `shell` (PowerShell, fresh process, timeout, tree kill); output caps with spill to `out/`; a loop with turn, token and time limits and a JSONL transcript; `tinyloop chat`, `dump-request`, `--version`.
- **Plan executor (M2):** plan schema and `tinyloop check` (`PLAN_FORMAT.md`); a deterministic first message per step; each plan runs on a `tinyloop/<plan>` branch in its own git worktree; executor-run verify, scope check against `allowed_paths`, repair turns; a commit per successful step, `.failed.patch` and reset on failure; `status.jsonl`, `STATUS.md` and per-step transcripts; `run`, `--from`, `step`, `status`, resume that skips finished steps, exit codes 0/2/3; a back-end interface with the built-in loop as default and pi/dsh as external processes.
- **Hardening (M4):** tool-call repair and text fallback, unknown-tool and `length` handling; guards for repeated calls, no progress and `needs_claude`; Windows process-tree kill, `-EncodedCommand` quoting, UTF-8 output, long paths; a shell deny-list (also blocks `git commit/rebase/merge/switch`).
- **Optional (M5):** opt-in `AGENTS.md` loading capped at 2,000 characters; the `/tinyloop-plan` Claude Code command.
- **Windows executable:** `npm run build:exe` makes `dist/tinyloop-0.1.0-win-x64.exe` (Node single executable application, Node 26.13 inside, about 96 MB), checked without Node on PATH: `--version`, `--help`, `dump-request`, `check`, and one real step on the `ok` fixture. Double-clicking opens a menu that stays open; `install` / `uninstall` (menu or command) put it in `%LOCALAPPDATA%\Programs\TinyLoop` on the user Path with a Start Menu shortcut, no admin.
- **Bench (not in the package):** byte-faithful logging proxy and prefix analyzer (now also timing the first generated token); NInfer probe; 12 fixture repositories (4 .NET, 4 TypeScript, 4 generic) plus `ok` and a 10/50-step `long-run`; suite runner and report; acceptance scripts for M1, the long runs and cache reuse; a local pi baseline setup in `bench/baseline/pi`.

### Measured so far (NInfer, Qwen4-35B-A3B, RTX 3090)

- First request for "Reply with OK": **864 prompt tokens** (limit 1,500, target 900). On the `ok` fixture: TinyLoop 950 vs pi 1,584.
- 20-turn session: 44 requests, append-only with one prefix hash.
- 10-step plan: **10 of 10 steps ok in 76 s**, no repairs, one prefix hash, no leftover processes; a re-run skips all 10.
- pi 1.10.0 keeps its prefix byte-stable too (5-call run, one hash).
- Unit tests: 44 of 44 pass on Windows.

### Known limits

- Cache-dependent checks are pending: T1.8's ≥ 95% cache reuse failed only because NInfer's Host tier was full of sessions restored at start (`AiAgentGuide/NInferNotes.md`); T3.3 (suite), T3.4 (cache across steps) and T4.5 (50-step run) wait until it is freed.
- The dsh back end is a placeholder command line (T0.6 not done).
- Tested on Node v26.13 (the package needs `>=22`). The developer's machine has only .NET 10, so the net8.0 fixtures need `DOTNET_ROLL_FORWARD=Major`.
- The package is private: build it with `npm pack`, it is not published. The exe is not code-signed, so Windows SmartScreen may warn on first run.
