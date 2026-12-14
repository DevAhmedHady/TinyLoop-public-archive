# TinyLoop UI — design (draft for the developer's OK, 2026-12-14)

> **Superseded 2026-12-14:** the developer chose to rebrand the dsh desktop app instead; see `GUI.md`. Kept for reference.

Goal: a desktop window for TinyLoop, packed into the same single `tinyloop.exe`. Chat with the local model in a folder, run plans and watch the steps, read run status. No new dependencies, no build step for the UI.

## Shape

- **`tinyloop ui [--port N] [--no-open]`** starts a small HTTP server on `127.0.0.1` (random free port) inside the TinyLoop process, then opens it as an **app window** with Microsoft Edge: `msedge --app=http://127.0.0.1:<port>/?t=<token>` with its own profile in `%LOCALAPPDATA%\tinyloop\edge-profile`, so there are no tabs or address bar. Edge is present on this machine; if Edge is missing it falls back to the default browser.
- **Security:** listens on 127.0.0.1 only; a random token is created per start and required on every API call (header), so other local web pages cannot drive it.
- **Lifetime:** the page sends a heartbeat; the server exits about 15 s after the window closes, or on Ctrl+C.
- **In-process:** the API calls the harness modules directly (`createSession`/`runTurns` in `src/loop.ts` with `onText`/`onToolCall`; `loadPlan`; `runPlan` with `log` and an `AbortSignal`; `readStatus`/`readAllRuns`). It does not shell out to the CLI. Live updates go to the page as Server-Sent Events.
- **Files:** `src/ui/server.ts` (HTTP, token, SSE, API), `src/ui/static/index.html`, `app.js`, `app.css` (plain HTML/CSS/JS, no framework), copied to `lib/ui/static` by the build and embedded in the exe by `sea/build.mjs`.
- **Exe behaviour:** double-click and the Start Menu shortcut open the UI. The text menu stays available as `tinyloop menu`; every CLI command is unchanged.

## Screens

1. **Chat:** folder box with recent folders and a Browse button (Windows folder dialog via PowerShell). Messages stream in; each tool call is a collapsible card (tool, arguments, capped output). Stop button. Footer: turns, prompt tokens, cached %, prefix hash. "New conversation" resets.
2. **Plans:** pick a `plan.yaml`; shows `check` errors and warnings. Run, Resume (`--from`) and Stop. Live step list: status, turns, repairs, tokens, seconds, commit; a failed step links to its `.failed.patch`. The run log streams below.
3. **Status:** the latest `STATUS.md` rendered as a table, and a list of past runs from `.tinyloop/runs` to open.
4. **Settings:** endpoint, model and config file (read from `tinyloop.config.yaml`, edits saved there); "Check server" does a read-only `GET /v1/models`.

Light and dark follow Windows. One request to the model at a time (NInfer runs one lane; the UI blocks a second chat or run while one is active).

## Tests and checks

- node:test: token required (401 without it), plan check endpoint, chat endpoint against the existing fake server, SSE event order. All current tests must still pass.
- Live: one chat turn that uses a tool in a copy of `bench/fixtures/ok`, and a plan run on the `ok` fixture, both against NInfer; screenshots of each screen in `dist/ui-shots/`.
- Rebuild and reinstall the exe; double-click opens the window.

## Effort and limits

About a day. Not included: editing plans in the UI, multiple chats at once, pi/dsh back ends in the UI (CLI only), code signing.
