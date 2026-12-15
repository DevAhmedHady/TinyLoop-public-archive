# TinyLoop GUI — rebranding the dsh desktop app (2026-12-14)

Decision (developer, 2026-12-14): take the dsh Electron desktop app (`apps/desktop`), rename it to TinyLoop, and run TinyLoop's agent behind it. Supersedes `UI.md` (a new small UI), kept for reference.

## Hard requirement: bring your own key (BYOK) and local providers (developer, 2026-12-14)

- **BYOK:** people enter their own API keys for hosted providers (OpenAI-compatible, Anthropic, DeepSeek, OpenRouter, Groq, Mistral and the rest of pi-ai's catalog). Keys are never written in config files and never logged; they belong in OS-protected storage (Windows Credential Manager or Electron `safeStorage`).
- **Local providers are first-class:** NInfer (`http://127.0.0.1:8080/v1`, `Qwen4-35B-A3B`, no key) is preconfigured as the default; any other local OpenAI-compatible server (Ollama, llama.cpp, LM Studio) is added with a base URL, its model list read from `/v1/models`, and no key.
- **What dsh already gives:** Settings > Models lists providers; "Add model provider" offers the pi-ai catalog (about 40 vendors) or a *Custom model API* (provider id, name, protocol `openai-completions | openai-responses | anthropic-messages | google-generative-ai`, base URL, API key, "Fetch available models" from `/models`). The key is saved through the credential seam under a reference (`apiKeyEnv: FAKE_BYOK_API_KEY`); the profile patch only holds the reference. Verified 2026-12-14.
- **Gap:** the default store `dsh-credentials-local` keeps keys in plain text in `$DSH_HOME/.credentials.yaml` (readable by the OS user only). Meeting the requirement needs a credentials provider backed by Electron `safeStorage` (DPAPI on Windows) or Credential Manager: task G2.5.
- **Gap:** a keyless local server still needs a placeholder `Authorization` header for pi-ai's OpenAI client (the NInfer row sends `Bearer local`); the Custom form should allow "no key" for local URLs: task G2.6.
- **TinyLoop CLI side:** `tinyloop.config.yaml` has one `endpoint`, `model` and optional `apiKey`. For G3 the TinyLoop agent takes its provider from the GUI's selection (route, base URL, resolved key) per session, so the CLI config needs a provider list and a key source (`apiKeyEnv` / OS store) only if the CLI should offer the same choice: task G3.6.

## Build environment (phase 1, measured)

- Node 26.15.0 (winget `OpenJS.NodeJS.LTS`), pnpm 11.29.1 (global); the repo pins pnpm 11.28.5 through `packageManager`, which pnpm 11 fetches by itself.
- The worktree has its own hooks folder: `extensions.worktreeConfig=true` and `git config --worktree core.hooksPath ../dsh-desktop-hooks` (2026-12-14).
- **Since 2026-12-14 the app builds from the TinyLoop folder itself** (Ahmed: one folder). The CLI moved to `packages/tinyloop/cli`, the root `package.json`/`tsconfig.json` are dsh's again, and `agent-tinyloop` imports the engine from `tinyloop/src/*.ts` (devDependency `tinyloop: workspace:*`, tsconfig reference `../cli`; bundled by tsdown, so packaging needs no extra package). `scripts/sync-engine.mjs` and the copied `src/engine/` are retired (kept in `dist/moved-2026-12-14/`). The old worktree `..\dsh-desktop` (branch `tinyloop-gui`) is superseded; its uncommitted work was applied here (`dist/dsh-desktop-wip.patch`).
- `pnpm install --frozen-lockfile`: ok, 6 min 46 s. **Pitfall:** its `postinstall` runs lefthook, which writes `pre-commit`, `pre-push` and `pre-merge-commit` into the *shared* `.git/hooks` of the TinyLoop repo (worktrees share hooks). They were moved to `.git/hooks-moved-2026-12-14`. Set `LEFTHOOK=0` for later installs.
- Windows **packaging** (dsh's unsigned-installer guide): since 2026-12-15 Visual Studio 18 Community with the C++ tools (MSVC 14.51) and Windows SDK 10.0.26100 are installed, and `apps/desktop/.env.windows` exists, so the full NSIS installer builds (`pnpm run package:win:x64:unsigned` in `apps/desktop`, from PowerShell; see G7.5). Also present: Python 3.14, PowerShell 7, Git, tar, .NET 10 SDK.
- Build results: see `## Build log` at the end.

## How the GUI reaches the agent (verified in code)

- **Processes:** Electron main (`apps/desktop/src/main.ts`) spawns the **Host** (`apps/desktop/src/host-process.ts`) as Electron-as-Node: `@deepseek-ai/dsh-desktop-host/lib/index.js` (`apps/desktop-host/src/index.ts`), which runs `runProfile({profile: 'desktop', args: ['--no-open','--host','127.0.0.1','--port','0']})`: the full Cordis plugin tree with the web server (`packages/host/webserver`).
- **Main ↔ Host:** Node IPC, lifecycle only (`starting`, `ready{url, injections}`, `fatal`, `shutdown`, `desktop-auth{secret}`, …; protocol v5 in `apps/desktop/src/host-protocol.ts`). The secret becomes the cookie `dsh-desktop-session` (`packages/host/authentication-desktop`).
- **Window ↔ Host:** the window loads the Web client (`apps/web` on `packages/client/web`, UI plugins in React 19) and talks to the Host over HTTP POST (unary) and the `/api/remote.mux` WebSocket (streams): the typed **Typert Remote** RPC (`packages/typert/*`, `packages/api/gateway`). About 61 services, 337 `@Remote` methods.
- **Sessions API:** `packages/api/session-controller` (`create`, `prompt`, `cancel`, `list`, `page`, `events`, `follow`, `observeEvent/State/Projections`, `selectModel`, …).
- **Session events:** `packages/core/session` (`user/message`, `assistant/message`, `assistant/attempt`, `tool/call`, `tool/result`, `turn/start|end`, `step/start|end`, `model/selection`); streaming text is `AssistantStreamFrame` (`packages/core/agent/src/runtime-types.ts`).
- **Agent seam:** `packages/core/agent-loop` registers `ctx.agents.setFactory(...)`; the interface is `AgentFactory` (`createAgent`, `resume`, `createFromData`) with a runtime Agent (`session`, `inbox`, `status`, `cancel`, `whenIdle`) in `packages/core/agent/src/index.ts`.
- **Model seam:** `ctx.llm.registerAdapter(...)` (`packages/llm/llm`); the OpenAI-compatible adapter is `packages/llm/llm-pi-ai`, with routes that can point at `http://127.0.0.1:8080/v1` (hint `DshOpenAiRouteIsPiAi.md`).

## Integration options

| Option | What | Effort | TinyLoop really behind the GUI? |
|---|---|---|---|
| **A. Agent-factory plugin** | A Cordis plugin in the desktop profile that replaces `agent-loop`'s factory: each session's turns run TinyLoop's loop (`src/loop.ts`) in-process; it writes the dsh session events and stream frames the GUI reads | ~1,000–2,000 lines; strict event contracts, `agent-loop` (~1.3k lines) as reference | Yes, for chat |
| **B. Replacement Host** | A new process that speaks Typert mux and the desktop IPC lifecycle, backed by TinyLoop | Large: 40+ methods with exact wire validation, plus lifecycle | Yes, but fragile against every upstream client change |
| **C. Provider only** | Configure a pi-ai route to NInfer; no code | Hours | No: dsh's own loop, prompt and tools run (about 9k startup tokens) |
| **D. Rebrand only** | Names, icons, About, installer | ~1 day | No |

**Recommendation: D + C first, then A.** D and C give a TinyLoop-named app talking to the local Qwen within days and prove the Windows build. A then swaps the agent while every GUI screen keeps working. B is not worth it. The plan executor (`tinyloop run`) has no dsh screen; in A it is exposed as a command or tool first, a dedicated panel later.

GUI features with no TinyLoop equivalent, to hide in the desktop profile (drop their plugins from the profile patch): sub-agents and teams, MCP, plugin manager and marketplace, DeepSeek accounts and sign-in, computer use, browser use, workflows, goals, schedules, skills, speech, live share, the auto-updater.

## Rebrand checklist

- `apps/desktop/scripts/electron-builder-config.mjs`: `productName` (line ~128), `executableName`, `artifactName`, the `dsh` URL protocol, the microphone usage text.
- App id: `DSH_DESKTOP_APP_ID` in `.env.windows` → e.g. `dev.tinyloop.desktop`.
- Icons: `apps/desktop/resources/icon*.png|svg`, `tray-windows.ico`; Web `apps/web/public/*`, `manifest.webmanifest`.
- About: `apps/desktop/src/main.ts` (`setAboutPanelOptions` ~1246, `showAbout` ~481); keep a "Based on DeepSeek Harness, © DeepSeek, MIT" line.
- Installer: `apps/desktop/installer/*.nsh|*.h`, `installer/assets`, `installer/locales/*.json`; publisher in `apps/desktop/package.json`.
- Sidebar brand: `packages/client/ui-brand-official`; strings in `apps/desktop/src/locale.ts` and package `locale/` folders.
- Licence: keep `LICENSE` and the DeepSeek copyright notice in the app and installer (MIT requirement); add TinyLoop's `NOTICE`.
- Updates: disable the auto-updater and mandatory-update checks (no update server).

## Milestones

### G1 — Windows build of stock dsh desktop (0.5–2 days)

| ID | Task | Depends | Status | Notes |
|---|---|---|---|---|
| G1.1 | Node ≥26.13.1, pnpm 11; separate worktree; `pnpm install` | – | done | 2026-12-14: Node 26.15.0, pnpm 11.29.1, `../dsh-desktop` at 5cbf6b8d; install ok (lefthook hook pitfall above) |
| G1.2 | `pnpm run build:artifacts`; launch with `start:desktop`; record failures | G1.1 | done | 2026-12-14: 9/9 gates pass (213 s); app launches on Windows (welcome + workspace screenshots in `dist/gui-shots/`) |
| G1.3 | Windows package without MSVC: `TINYLOOP_PORTABLE=1` builds a zip of the app folder | G1.2 | done | 2026-12-14: developer said **do not install Visual Studio** (an aborted VS Installer modify left VS Community 2026 marked incomplete; nothing added). MSVC was needed for the Computer Use helpers (`cua-windows`, `app-cast`, `cua-animations`), the shared-texture addons (`apps/desktop` `build:native`, loaded lazily by Electron Main) and the NSIS UI plugin (`installer/window-frame.cpp`). Portable mode skips them and targets `zip` (`desktop-toolchain-preflight.ts`, `package-target.ts`, `prepare-dsh.ts`, `electron-builder-config.mjs`); `desktop-build-paths.mjs` now names `TinyLoop.exe`. Run from PowerShell (Git Bash tar breaks on `C:`). Result: `tinyloop-desktop-0.3.0-rc.2-win-x64-unsigned.zip`, 426,482,001 bytes, SHA256 2FB952E1…8F8E, copied to `TinyLoop/dist/gui/`; packaged runtime smoke passed (koffi, sharp, pty, pnpm, rg, Office); unzipped `TinyLoop.exe` launched and chatted through NInfer with a shell tool call (33.6K tokens, dsh agent). Electron user data still goes to `%APPDATA%\@deepseek-ai` (app.name from package name): rename in G2.1 |

### G2 — Rebrand and local model (1–2 days)

| ID | Task | Depends | Status | Notes |
|---|---|---|---|---|
| G2.1 | Rebrand checklist above on a branch in the worktree | G1.2 | doing | 2026-12-14 branch `tinyloop-gui` in `../dsh-desktop` (uncommitted): product name, About (keeps the DeepSeek MIT notice), menus and dialogs (`apps/desktop/src/locale.ts`), sidebar and hero brand, TinyLoop mark, icons. Data folder: `apps/desktop/src/tinyloop-user-data.ts` (first import of `main.ts`) sets userData to `%APPDATA%\TinyLoop` and moves `%APPDATA%\@deepseek-ai\dsh-desktop` once; skipped when `--user-data-dir` is given (dev). Not yet tested in a package. Packaged exe name in `scripts/desktop-build-paths.mjs` |
| G2.2 | Desktop profile patch: pi-ai route to NInfer `Qwen4-35B-A3B`, catalog entry, default model; drop the plugins listed above | G1.2 | done | 2026-12-14 `apps/desktop-host/cordis.patch.yml`: provider row `llm-pi-ai-ninfer` (keeps the Models dictionary free for BYOK), `agent-default-model` = ninfer, plugin manager and recommendations off. Test: chat with a PowerShell tool call through NInfer ok (dsh agent, 22.1K tokens) |
| G2.3 | Disable updater and sign-in screens; Welcome goes straight to the workspace | G2.2 | doing | 2026-12-14: `needsWelcome()` returns false. Left: "Sign in" menu item, DeepSeek API card, updater |
| G2.4 | BYOK test: custom provider with a dummy key against a fake OpenAI server | G2.2 | done | 2026-12-14: "Add model provider > Custom model API", `Fetch available models` and the chat both sent `Bearer <dummy>` to the fake server; key not in app logs, only in `.credentials.yaml` |
| G2.5 | Secure key store | G2.4 | done | 2026-12-14: `credentials-local/src/protect.ts`: on Windows the whole credentials document is stored DPAPI-protected (CurrentUser, entropy `tinyloop-credentials-v1`) behind a header line; reads decrypt, writes encrypt, a plain document is rewritten protected at start (verified: the earlier plain file was migrated, `sk-dummy` appears in no file under the home or userData, BYOK chat still sends the key). DPAPI runs through `powershell.exe` (about 1.2 s per call; the last document is cached). Later: a native call (koffi or Electron `safeStorage` in main) |
| G2.6 | Local providers | G2.4 | done | 2026-12-14: Custom model API form has Ollama / LM Studio / llama.cpp preset buttons (id, name, protocol, base URL); a route created with no key on an OpenAI protocol gets `headers.Authorization: Bearer local`. Verified with a keyless route against the fake server (`Bearer local` received; discovery sends no auth) |
| G2.7 | MCP, sub-agents, computer use off by default (settings, not removed) | G2.2 | todo | |

### G3 — TinyLoop agent behind the GUI (A1, chosen by the developer 2026-12-14)

The developer chose **A1, "Replace the engine"**: TinyLoop's own loop runs every chat in TinyLoop mode, byte for byte like the CLI (prefix sha256 `b86f1d3f…`). Streaming, stop, model switching, history and resume are rebuilt on it. DeepSeek's Standard mode stays as the fallback until parity.

**Shape (one seam, one adapter):** dsh's `agent-loop` keeps the session lifecycle it already does well (inbox, claim, `turn/start`/`turn/end`, cancel signal, status, persistence). Inside `Agent.turn()` a new **turn-engine seam** hands the whole step loop to a registered engine when it accepts the session (its preset is `tinyloop`). The engine is TinyLoop's `runTurns` with its `Conversation` (exact request bytes, sent by TinyLoop's own HTTP client, not dsh's LLM adapter), tools, guards and limits. A single adapter file in the plugin translates TinyLoop events into dsh session events and stream frames; it is the only file that imports dsh internals, so upstream changes break in one place.

| ID | Task | Depends | Status | Notes |
|---|---|---|---|---|
| G3.1 | Read `agent-loop`, `AgentFactory`, session event and stream-frame contracts; write the adapter design | G2.2 | done | 2026-12-14: see **G3 design** below (A2 prototype measured; the developer then chose A1) |
| G3.2 | TinyLoop engine API (TinyLoop repo): `Conversation` gets `apiKey` (Authorization header, body unchanged), `snapshot()`/`restore()` of its stored messages, and an `onDelta` stream callback; `runTurns` passes text and tool-call deltas out; tests; prefix hash unchanged | — | done | 2026-12-14: `src/provider/chat.ts`: `ConversationOptions {apiKey, headers}` (key in a `#private` field, body unchanged), `snapshot()`/`restore()`, `send(signal, onDelta)` with `StreamDelta`; `src/loop.ts`: `onRequest`, `onDelta`, `onToolStart`, `onNote`, `onToolCall(..., call, index, text)`, `StartOptions.connection/restore`. 49/49 tests; prefix `b86f1d3f…` unchanged |
| G3.3 | Turn-engine seam in `packages/core/agent-loop` (the only upstream patch): `TurnEngine` interface, `ctx.agentLoop.setTurnEngine()`, `Agent.turn()` delegates when `accepts()`; claim, `turn/start`/`turn/end`, cancel and inbox return stay dsh's; tests | — | done | 2026-12-14: `packages/core/agent-loop/src/turn-engine.ts` (interfaces, `turn-engine-note` message source), `AgentLoop.setTurnEngine()/turnEngineFor()`, `ReactLoopAgent.engineTurn()` writes `step/*`, `user/message`, `assistant/message|attempt` (via `AssistantStreamAttempt`), `tool/call`, `tool/result`; cancel keeps streamed text as interrupted and closes open calls. `tests/turn-engine.spec.ts` 3 tests; agent-loop 549 pass |
| G3.4 | Plugin `packages/tinyloop/agent-tinyloop`: engine code synced from `TinyLoop/src` by a script (hash test pins `b86f1d3f…`); `dsh-adapter.ts` writes `step/start`/`step/end`, `assistant/message`, `tool/call`, `tool/result` and stream frames; the conversation snapshot is saved per step for resume | G3.2, G3.3 | done | 2026-12-14: `packages/tinyloop/agent-tinyloop` (`@deepseek-ai/dsh-agent-tinyloop`; the scope is forced by the release tooling): `scripts/sync-engine.mjs` copies 22 files to `src/engine/` (`SOURCES.json` hashes; lint-ignored), `engine-turn.ts` (the only seam user), `stream.ts` (deltas to chunks), `store.ts` (`<DSH_HOME>/tinyloop/sessions/<id>.json`), runs and transcripts in `<DSH_HOME>/tinyloop/runs/<id>`. 5 tests incl. pinned prefix and byte-for-byte resume |
| G3.5 | Model and provider mapping: the session's selection resolves to base URL, model and key from the dsh route config and the DPAPI credential store (NInfer, BYOK OpenAI-compatible, local presets); other protocols get a clear "use Standard mode" error | G3.4 | done | 2026-12-14: `llm-pi-ai` event `llm-pi-ai/route-connection` (api, baseURL, headers, key via the same credential path); `connection.ts`: workspace `tinyloop.config.yaml` first (as the CLI), route sets base URL and model, remote routes drop the thinking field, BYOK key replaces the placeholder bearer; non-OpenAI protocols refused with a Standard-mode hint |
| G3.6 | Profile: preset `tinyloop` mounts the plugin, stays default; Standard selectable | G3.4 | done | 2026-12-14: `apps/desktop-host/cordis.patch.yml`: row `agent-tinyloop` + preset `tinyloop` (`plugins: []`, order 0, registry default) |
| G3.7 | **Milestone 1:** a chat streams through TinyLoop's loop; request prefix hash equals the CLI's (logged by the plugin and checked through `bench/proxy`); cache hits across steps on NInfer | G3.5, G3.6 | done | 2026-12-14 dev app, route through `bench/proxy` on :8081: GUI request body **identical** to the CLI body for the same message (2,942 bytes); steps append byte for byte; prefix `b86f1d3f…` in the engine transcript. Shell task: 3 requests, 2.9K tokens total (vs 33.6K on the DeepSeek agent), NInfer cache 851 of 881/935/1,010 (prefix checkpoint); growth between steps blocked by NInfer `no Host room` (server side) |
| G3.8 | **Milestone 2:** stop mid-stream and mid-tool, model switch between NInfer and a BYOK route, history after restart, resume of an old session | G3.7 | done | 2026-12-14 dev app: stop during `Start-Sleep 30` ended the turn in 1 s (shell killed, result "aborted", call closed); stop mid-stream kept the partial reply as interrupted; next message ran normally. Switch to a BYOK route (fake server :8099, key `sk-dummy…` from the OS store) sent `Bearer` only, key absent from body and from `DSH_HOME`; back to NInfer continued the same conversation (cache 851). Restart: old session reopened with history, next request extended the pre-restart body byte for byte |
| G3.9 | Plan runs from the GUI: a `/plan` command first (runs `tinyloop run` on a plan file in the workspace, streams its status) | G3.7 | done | 2026-12-14: `src/plan.ts` in the plugin: `/plan <file> [step]` in a TinyLoop session runs the synced executor (`runPlan` + `BuiltinBackend`, which now takes the BYOK `connection`) with the session route, streams the run log and then STATUS.md as the reply; the chat conversation is untouched. Dev app on NInfer: plan `gui-demo` step s1 ok in 5 s, commit on `tinyloop/gui-demo`. Stop aborts the run (executor resets the step). Tests: parse + fake-server run |
| G3.10 | **Milestone 3:** portable zip; data-folder move from `%APPDATA%\@deepseek-ai\dsh-desktop` checked on the package; startup and per-request tokens recorded | G3.8, G1.3 | done | 2026-12-14: `dist/gui/tinyloop-desktop-0.3.0-rc.2-win-x64-unsigned.zip` 426,568,846 bytes, SHA256 CCFEA4BC…84C3 (previous zip kept as `…g1-engine-preA1.zip`); packaged smoke passed. Unzipped TinyLoop.exe (fresh DSH_HOME): `%APPDATA%\@deepseek-ai\dsh-desktop` (test data from G1.3) moved to `%APPDATA%\TinyLoop` on first start; TinyLoop-mode shell chat on NInfer: 2 requests, 1,833 prompt tokens (1,702 cached, 93%), prefix `b86f1d3f…`. Seen from this app only: %APPDATA% writes from here may be virtualised |
| G3.11 | TinyLoop CLI config: provider list and key source (`apiKeyEnv`, OS store) shared with the GUI | G3.2 | partly done | 2026-12-14: `apiKeyEnv` config key (`src/config.ts connectionFor`), used by `tinyloop chat` and the builtin back end of `run`/`step`; key only in the Authorization header (test: body unchanged, prefix unchanged); missing variable is a config error. Verified on the CLI against a fake server. Also fixed `chat` crashing when piped input ends during a turn. **Open (owner decision):** whether the CLI should also read keys from the GUI's DPAPI store and share its provider list |

### G3 design (2026-12-14, G3.1)

**Seam found:** dsh *agent presets* (`packages/preset/agent-preset`, registry default in `agent-preset-registry`). A preset is the per-session list of child plugins (persona/system prompt, tools, compaction). The composer shows a preset picker; a session keeps its preset. This gives "TinyLoop by default, DeepSeek agent selectable" without touching the turn driver.

**Measured (same prompt, NInfer, empty folder, "list files with a shell command and count them"):**

| Agent | Tools | Tool schema chars | System chars | Input tokens per request | Session total |
|---|---|---|---|---|---|
| DeepSeek Standard (portable build) | 33 | 33,622 | 8,662 | ~11,100 (9,994 cached) | 33.6K (3 steps) |
| `tinyloop` preset prototype (YAML only) | 7 (`read`, `write`, `edit`, `grep`, `glob`, `pwsh`, + `load_workspace_dependencies` from the root) | 8,029 | 1,073 | ~2,400 | 5.0K (2 steps) |
| TinyLoop CLI frozen prefix | 6 | ~1,300 | ~800 | ~900 | — |

Cache check (2026-12-14): the harness side is append-only: one `system/message` and one `request/header` per session, no header change between steps; step 2 = step 1 + assistant message + tool result (the working-directory reminder sits after the user prompt). The miss is NInfer's: every request in both runs logged `context cache: no Host room for this request's endpoint`, so no checkpoint of step 1 was kept. The Standard run's 9,994 hit was a checkpoint captured at 16:44 from an earlier session, and its steps 2 and 3 did not reuse step 1 either. Same cause as `NInferNotes.md` (Host tier full); re-measure after the developer frees the Host tier.

**Options for the rest of G3:**

| Option | What | Effort | Keeps GUI features | Requests identical to the CLI |
|---|---|---|---|---|
| **A2. Preset + TinyLoop tools plugin** (recommended) | Keep dsh's turn driver (events, stream, stop, resume, approvals). A `tinyloop-agent` plugin in the preset registers TinyLoop's 6 tools with its exact schemas and caps (ported from `src/tools/`) and its fixed prompt; TinyLoop loop rules ride dsh hooks (`agent/pre-step`, `agent/request`, `agent/turn-stopping`): max 4 calls per step, empty/cut-off nudges, repeat guard, budget | ~400–600 lines, 1–2 days | Yes | Nearly: same prompt and tools; dsh adds its message framing |
| A1. Replace the agent factory | TinyLoop's `runTurns` drives the turn; re-implement inbox splices, session events, stream frames, model selection and resume | ~1.5–2k lines, 4–8 days, breaks on upstream contract changes | Only what is re-implemented | Yes |

### G4. Chat Redesign (owner, 2026-12-14 18:20Z: "Check the design in TinyHarness Chat redesign and fully apply it")

Design: the owner's artifact "TinyLoop Chat Redesign" (4 screens: dark chat while the agent works, plan run, Settings › Models, new session in light), copied to `AiAgentGuide/Design/ChatRedesign/`. Rule: every element shows real data or is hidden and listed.

| ID | Task | Status | Result |
|---|---|---|---|
| G4.1 | Host data in agent-tinyloop: request stats + kept bodies (`stats.ts`), model-server status from read-only GETs (`server-status.ts`), changed files/diff/revert of tool-written paths (`changes.ts`), plan-run registry with live activity and stop-after-step (`plan-runs.ts`), `ctx.tinyloop` hub | done | tests/panels.spec.ts 3 tests |
| G4.2 | `packages/tinyloop/ui-tinyloop`: Host Typert service `tinyloopPanels`, client palette (overrideTokens, light+dark), window layout CSS, reduced-motion | done | typecheck 5/5, oxlint clean |
| G4.3 | Screens: sidebar server card, Plans panel, header line, Changes + Raw requests views, Inspector right tab, new-session headline + starters (hero.frame portal into the composer dock), brand tile + engine version, Models card status + other local servers | done | |
| G4.4 | Check against the mockups in the dev app, fix | done | remote mounted by the plugin; settings via account menu; right pane tab host rounded; no backdrop-filter on the sidebar (fixed toggle); in-flight stats |
| G4.5 | Portable zip, screenshots side by side, report with the unwired list | done | dist/gui/…unsigned.zip 426,657,383 B, SHA256 6E36857C…; dist/gui-shots/redesign-*.png |
| G7.1 | One folder: the app builds from TinyLoop; CLI moved to `packages/tinyloop/cli`; plugin runs the CLI engine from source | done | 2026-12-14 (owner: "work in the same folder TinyLoop"; card "Move CLI to packages/tinyloop/cli"). Root package.json/tsconfig.json are dsh's + `tl:*` aliases; `tsdown.config.ts` skips the CLI; `.oxlintrc.json` ignores it; engine copy and sync script retired (`dist/moved-2026-12-14/`). CLI 70/70, prefix b86f1d3f, typecheck 5/5, oxlint clean, vitest 17/17, build:artifacts 9/9 |
| G7.2 | Redesign gaps 1-7: sidebar search + Chats/Plans/History + running card; header VS Code/terminal; compact tool rows (read, grep/glob, edit diff, write, shell with live output); Thinking chip, Stop pill, follow-up hint; Plans (Check plan, Open plan file…, plans in the sidebar); Settings (Local/Hosted groups, Test, Replace key, Tools & shell, Limits, Keyboard, About); new session folder cards (branch, changed files) + Load AGENTS.md | done | 2026-12-14: `ui-tinyloop/src/client/{redesign.tsx,redesign.css,redesign.module.css,desk.ts,Sidebar.tsx,Chat.tsx,SettingsPages.tsx}`, Host `agent-tinyloop/src/desk.ts` (+ `tests/desk.spec.ts`); engine `onToolOutput` (display only). Live-checked on NInfer |
| G7.3 | Last design gaps: Chats tab is the flat RUNNING / PROJECTS / TODAY / EARLIER list (stock Workspace tree and Projects/Automation/More rows behind "Folders, automation and more", tab `folders`); Changes and Raw requests on the header row when its content box is at least 560 px wide (container query; the stock header folds tabs past (width-48)/120); boot wordmark TINYLOOP (`packages/client/web/src/boot-page.ts`); Projects list in the sidebar (opens the Projects page); new-session folders as one list; Load AGENTS.md chip in the composer (`conversation.input.left`, AgentsChip); key line and Add/Replace key on DeepSeek's own rows (`llm-deepseek`, `llm-deepseek-api-key`) | done | 2026-12-14: Sidebar.tsx, Hero.tsx, Settings.tsx, redesign.css/.module.css, index.ts; typecheck 5/5, oxlint clean, vitest 22/22, build 9/9 |
| G7.4 | Inspector opens at the design's 320 px (new `ctx.layout.preferRightbar(px)`: first-open width, ignored once the user drags or a width is saved); file count badge on the Changes tab (HeaderInfo sets `data-tl-count`, drawn by redesign.css); header path shrinks with an ellipsis, title and path have full-text tooltips; tab pill overlaps the title column by 130 px so three tabs fit beside the title with the Inspector open at 1440 px | done | 2026-12-14: ui-layout service.ts/stores.ts (+ store test, three test mocks), Views.tsx, index.ts, redesign.css, tl.module.css. Pre-existing on HEAD, not from this: ui-sidebar sidebar-root/snapshot specs expect the old "DSH Local Build" brand text, and the document-preview license-bundle spec |
| G7.5 | Session management: Pi-style compaction, no turn cap, context ring in the composer (hover details, click compacts), sub-sessions (button, `/subsession`, tool `new_session`), todo hint on new requirements, Thinking toggle wins over the selection's effort, sub-agent limits and live progress, todo-in-sidebar default opens the Inspector; first NSIS installer | done (not live-checked) | 2026-12-15: CLI `compaction.ts`, `loop.ts`, `guards.ts`, `tools/new-session.ts`; Host `agent-tinyloop/src/{session-ops,hub,engine-turn,commands,index}.ts`; client `ContextRing.tsx`, `Chat.tsx`, `Inspector.tsx`, `redesign.tsx`. Prefix dd926a9e (12 tools). CLI 81/81, vitest 36/36, typecheck 5/5. Installer `dist/gui/tinyloop-desktop-0.3.0-rc.3-win-x64-unsigned.exe` 321.6 MB, SHA256 9FE8420A…6508, packaged smoke passed; needed `/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS` in `packages/computer-use/app-cast/native/build.mjs` (MSVC 14.51) |

### Redesign changes in shared files

Small, additive edits in files the Projects work also touches (2026-12-14):

- `agent-tinyloop/src/engine-turn.ts`: optional `desk` in EngineOptions; shell start/output/end calls to it; `onToolOutput` hook. Engine imports now `tinyloop/src/*.ts`.
- `agent-tinyloop/src/hub.ts`: 6th constructor parameter `desk`; engine imports `tinyloop/src/*.ts`, `ENGINE_VERSION` from `./engine-version.ts`.
- `agent-tinyloop/src/index.ts`: builds `Desk` with the limits and passes it to the hub and engine; exports Desk types; engine imports as above.
- `agent-tinyloop/package.json`, `tsconfig.json`: devDependency `tinyloop: workspace:*`, reference `../cli`.
- `ui-tinyloop/src/types.ts`: appended the TinyLoopFolderInfo … TinyLoopEngineInfo types.
- `ui-tinyloop/src/index.ts` (Host): `@Remote` methods folderInfo, openFolder, checkPlan, findPlans, liveShell, routeInfo, testRoute, engineInfo.
- `ui-tinyloop/src/client/index.ts`: `DeskData`, `registerRedesign(...)`, `import './redesign.css'`, PlansPage gets desk/workspaces/startChat; the Plans panel-list row is gone (the sidebar switch opens Plans).
- `ui-tinyloop/src/client/{Settings,Plans,Hero}.tsx`: route extras, Check plan / Open plan file, HeroFolders.
- `ui-tinyloop/package.json` + `tsconfig.client.json`: devDependencies/references for `dsh-client-shortcuts` and `dsh-client-ui-tool`; `publishConfig` instead of `private` (packaging).
- `pnpm-lock.yaml`; root `tsdown.config.ts`, `.oxlintrc.json`, `package.json`, `tsconfig.json`.

**NEXT TASK:** (after G7) the owner's answers (commit both repos, G3.11 key store); redesign leftovers in the G4 report's unwired list. A1 leftovers: the G3.11 open question (CLI reading the GUI's key store); commit both repos when the owner answers the commit card.

## Build log

- 2026-12-14 `pnpm install --frozen-lockfile` (pnpm 11.28.5 via packageManager): ok, 6 min 46 s; only "Unsupported platform" warnings for the darwin/linux native packages, which are optional. No native module failed: node-pty, koffi, sharp install prebuilt Windows binaries.
- `pnpm run build:artifacts`: 9 passed, 0 failed (host compiler 83 s, client compiler 72 s, bundles, Web build), 213 s.
- `pnpm run start:desktop` (with `DSH_HOME` and `DSH_DESKTOP_USER_DATA_DIR` in a scratch folder): downloads the Electron binary on first run, then opens the welcome window and the workspace (`dsh-app://app/`, title "DSH Local Build"). One harmless log error: no handler for `dsh-desktop:mandatory-status` (dev build has no update policy). DevTools on `127.0.0.1:9222` in dev builds, used for the screenshots.
- `package:desktop:win:x64:unsigned --check`: needs `apps/desktop/.env.windows` (`DSH_DESKTOP_APP_ID`, mandatory-update origins and `DSH_DESKTOP_MANDATORY_UPDATE_CONFIG` with nonempty `allowedAuthOrigins`; placeholder `*.invalid` values written in the worktree), then fails: Visual Studio C++ build tools missing (Visual Studio is installed without the C++ workload).

### G5. Engine fixes from the merge-file check (coordinator note 19:16Z, after Ahmed's "Need to check this issue")

| ID | Task | Status | Notes |
|---|---|---|---|
| G5.1 | Policy: `merge\b` matched `merge-file`; END lookahead, help allowed | done | tools.test lookalikes |
| G5.2 | Shell: `git <cmd> --help` / `git help <cmd>` → `git <cmd> -h` (Git for Windows opens a browser); GIT_PAGER/PAGER=cat | done | `textHelp`, `SHELL_ENV` |
| G5.3 | NearRepeatGuard: core command (no quotes, redirections, assignment, cmd /c, filter stages) warn 4 / stuck 6; same output warn 4 / stuck 8; reset on file change; ProgressGuard uses the core | done | guards.test replays 9 of the 28 variants |
| G5.4 | CLIXML from Windows PowerShell stderr decoded to plain lines (-OutputFormat Text does not help with -EncodedCommand) | done | `decodeClixml` |

### G6. Projects and folders (Ahmed 19:36Z: "add the same hierarchy of Projects, categories, folders … like claude desktop")

Option 2, picked by Ahmed at 20:19Z: a project is its own item, as in claude.ai. It has a name, instructions, files, any number of folders on disk (Workspaces) and its own chats. A chat belongs to at most one project. Sidebar folders (categories) group projects, and Pinned sits on top. Code is in `packages/tinyloop/agent-tinyloop/src/projects.ts` (Host) and `packages/tinyloop/ui-tinyloop/src/client/Projects.tsx` (page).

| ID | Task | Status | Notes |
|---|---|---|---|
| G6.1 | Host store `projects.ts` (`<dataDir>/projects.json`): folders (create, rename, delete, move); projects (create, update, remove) with folderId, instructions (8,000 chars), files (20, 24 KB each, 48 KB total, text only; a short path is read from the first folder), workspaces, sessionIds and pinned; `assign(sessionId, projectId)`. `parseProjects` still reads the first format (one project per folder, keyed by path). `preamble(sessionId)` puts `<project name>` and `<project_file>` blocks in the **first user message** of a chat in a project (engine-turn, only when there is no saved conversation), so the prefix stays `b86f1d3f…` | done | tests/projects.spec.ts, 3 tests |
| G6.2 | New chat from a project page: the client calls `expectChat(projectId, folder)` and then `startSession`. On the chat's first turn, engine-turn calls `claimNew(sessionId, workdir)`, which puts the chat in the project if it runs in that folder within 10 minutes. The Host assigns the chat because the client cannot get the new session id from `startSession` | done | |
| G6.3 | Remote `tinyloopPanels`: projects, createProject, saveProject, deleteProject, assignChat, expectChat, projectFiles, createFolder, renameFolder, deleteFolder, moveFolder | done | typecheck 5/5, oxlint clean |
| G6.4 | Client: a "Projects" sidebar entry; a page with Pinned, folders (collapse, rename, delete, move up, drag a project onto a folder) and a project page (rename, folder, pin, delete, chats from any folder with New chat, folders on disk, instructions, files). The chat menu has "Move to project" (each project, Remove from, New project with this chat) and "Open project". The Workspace menu has "New project from this folder" and "Open project …". Hero's "Load AGENTS.md" adds the folder's AGENTS.md to the chat's project, and makes a project if there is none | done | dev app: a New chat in proj-a joined it; its first message had the instructions and docs/style.md; 928 prompt tokens, 851 cached; Move to project worked. Shots dist/gui-shots/projects2-*.png |
| G6.5 | Sidebar Workspace list grouped by project or folder (needs a change in upstream `ui-workspace` tree/browser) | todo | follow-up |
| G6.6 | Standard (DeepSeek) mode does not get project instructions yet | todo | |
