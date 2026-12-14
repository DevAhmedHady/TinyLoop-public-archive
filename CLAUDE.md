# TinyLoop — agent instructions

TinyLoop is Ahmed's copy of DeepSeek Harness (dsh, upstream `deepseek-ai/deepseek-harness`, MIT), used to build a lean local coding-agent harness that runs Qwen4-35B-A3B on NInfer on one RTX 3090 and executes small plans written by Claude.

**Layout (2026-12-14):** one folder, one pnpm workspace. The CLI and engine live in `packages/tinyloop/cli` (package `tinyloop`); the desktop app's TinyLoop plugins in `packages/tinyloop/agent-tinyloop` (runs the CLI's engine from source through the workspace link, no copy) and `packages/tinyloop/ui-tinyloop`. The root `package.json` and `tsconfig.json` are dsh's. CLI commands from the root: `pnpm tl:build`, `pnpm tl:test`, `pnpm tl:build:exe` (exe in `dist\`), `pnpm tl:prompt-md`, `pnpm tl:proxy`. Do not work in `..\dsh-desktop` (old worktree, superseded).

**Before any work, read `AiAgentGuide/README.md`.** Its routing table says which guide file to read for the task at hand. Read it first in every session, and again when the work moves into an area another routing row names. **Say which guide files you consulted** before presenting findings.

## Token rules (this repository is about 26,000 files in 473 packages)

- **Never list, glob or grep the whole repository.** Start from `AiAgentGuide/RepoMap.md`, open the one package or file it names, then search inside that folder only.
- **Upstream `AGENTS.md` (16 KB) is not loaded by default.** Read it only before changing upstream dsh code under `packages/`, `vendor/` or `apps/`. The same holds for `docs/architecture.md` and `docs/core-guidelines/`.
- **Skip by default:** `node_modules/`, `website/`, `apps/web/`, `apps/desktop*/`, `snapshots/**` (except the sidecars `RepoMap.md` names for measurement), `docs/*.zh.md`, `*.i18n.yaml`, `.agents/notes/archived/`.
- Read a file in slices (offset/limit) when it is over about 400 lines; most package READMEs state the contract you need in their first screen.

## Session notes and live state

- Log lessons to `AiAgentGuide/SessionNotes/<YYYY-MM-DD>_<task-slug>.md` the moment they happen. The folder is git-ignored; create it on the first lesson if it is missing. One dated bullet per lesson: what happened, then what is structurally true, with file paths.
- Keep a `## LIVE STATE` block at the top of that file and keep it current after every action that changes where things stand: the task, decisions and the developer's corrections, what is done and still to do, anything running (and whether it is safe to kill), how to resume, non-default configuration in force, the branch and what is uncommitted, open questions, and key numbers already measured. It is a snapshot, not a log: rewrite entries in place.
- After a context compaction, re-read this session's notes file before continuing.
- When the task's work is ready, **offer** the post-task guide update (`AiAgentGuide/RecurringTasks/_Index.md`) and ask; never run it unprompted.

## Standing rules

- Commit, push or open a pull request only when the developer asks. Never force-push.
- Design questions get options, trade-offs and a recommendation before any code.
- The local model server (NInfer on `127.0.0.1:8080`) is the developer's; never restart or reconfigure it unless asked.
