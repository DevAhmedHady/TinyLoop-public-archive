# TaskPlans — how to execute each task

One file per milestone (`M0.md` … `M5.md`). Each task is a `## <ID>` heading, so `grep -n "^## T1.3" AiAgentGuide/TaskPlans/*.md` finds it. Status lives only in `../Milestones.md`; these files hold the how.

Every task section has the same parts:

- **Goal**: the outcome in one or two sentences.
- **Depends on**: tasks that must be `done` first.
- **Read first**: plan sections and files. Read nothing else unless a step says so (token rules in `CLAUDE.md`).
- **Files**: what to create or change. Paths are relative to the TinyLoop root.
- **Steps**: in order.
- **Acceptance**: checks that must pass before the task is marked `done`. Record their results in the Milestones Notes column.
- **Out of scope**: what belongs to a later task.

## Conventions for all tasks

- Layout since 2026-12-14: the CLI package is `packages/tinyloop/cli`; `src/`, `lib/`, `npm test` and `npm run proxy` below mean `packages/tinyloop/cli/src/`, its `lib/`, `pnpm tl:test` and `pnpm tl:proxy`.
- Code: TypeScript, strict, ESM (`"type": "module"`, NodeNext), Node 22 LTS. Source in `src/`, build output in `lib/` (git-ignored). One runtime dependency (`yaml`); adding another needs the developer's OK.
- Tests: Node's built-in runner (`node:test`, `node:assert/strict`). Test files sit beside the code as `*.test.ts` and run from `lib/` with `npm test` (`tsc -p . && node --test "lib/**/*.test.js"`; T1.1 adds the script).
- Names: CLI `tinyloop`, state folder `.tinyloop/`, run branches `tinyloop/<plan>`, commit prefix `tinyloop(<plan>):`.
- Model server: NInfer at `http://127.0.0.1:8080/v1`, model id `Qwen4-35B-A3B`. It belongs to the developer: never restart or reconfigure it. Measure through the proxy (`npm run proxy`, port 8081) and analyse with `node bench/proxy/analyze.mjs`.
- Live-server tasks run on the developer's Windows machine (a remote shell cannot reach `127.0.0.1:8080`). Unit tests must not need the server: use a fake server in the test.
- Never run whole-repo commands (`git status`, `find .`) through a connected-folder shell; see `../AgentHints/ConnectedFolderShellIsSlowOnThisRepo.md`.
- Commit only when the developer asks.
