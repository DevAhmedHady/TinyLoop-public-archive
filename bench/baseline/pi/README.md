# pi baseline (T0.5)

Recorded 2026-12-14 on the developer's machine (Windows 11, Node v26.13.0).

- **Package and version:** `@earendil-works/pi-coding-agent` **1.10.0** (repository `github.com/earendil-works/pi`, CLI `pi`, Node `>=22.19.0`). The bare npm name `pi-coding-agent` is only a name reservation. Installed **here only**: `package.json` in this folder, `npm install` here; `node_modules/` is git-ignored. Nothing global, nothing in the root `package.json`. (npm notes `protobufjs` has an unapproved postinstall script; it did not run and pi works without it.)
- **Provider config:** pi reads providers from `<agent-dir>/models.json`, where `baseUrl` is a literal. `run-pi.mjs` therefore writes a fresh agent dir in `%TEMP%\pi-agent-*` per run (deleted afterwards) and points `PI_CODING_AGENT_DIR` at it, so nothing from `~/.pi` is read or written. Provider `ninfer`: `api: openai-completions`, `baseUrl` = the run's proxy, `apiKey: placeholder`, model `Qwen4-35B-A3B` (`reasoning: true`, context 131,072, `maxTokens` 8,192), `compat.thinkingFormat: qwen-chat-template`.
- **Non-interactive command line** (verified by hand on the `ok` fixture: printed `OK`, exit 0, one request):

  ```
  node <pi>/dist/bundle/cli.js --print --provider ninfer --model Qwen4-35B-A3B --thinking off --no-session --offline -- "<message>"
  ```

  wrapped as `node bench/baseline/pi/run-pi.mjs {base_url} {message_file}`; `suite.config.yaml` here sets `piCommand` to that (absolute path to `run-pi.mjs`, because the command runs in the fixture worktree).
- **What pi sends:** `stream: true`, `stream_options.include_usage`, `store: false`, `max_tokens: 8192`, `chat_template_kwargs: {enable_thinking: false, preserve_thinking: true}`, tools `read, bash, edit, write`, a 2,583-character system prompt. Default pi resources are on (extensions, skills, context files), but the fresh agent dir and the fixture hold none.

## Measured so far

| Run | Result |
|---|---|
| `bench/results/baseline-pi-startup` (`ok`, 1 run each) | Startup (first request prompt tokens): **pi 1,584**, **TinyLoop 950** (prefix 851 of it cached). Both solved. TinyLoop made 2 calls (the model read README.md before answering OK). |
| `bench/results/baseline-pi-stability` (`ts-fix-test`, pi, 1 run) | Solved, 5 calls, **append-only chain with 1 prefix hash**: pi's prefix stayed byte-stable |

Token totals and cached shares from 2026-12-14 are skewed by the full NInfer Host tier (`AiAgentGuide/NInferNotes.md`); re-run the baseline after it is freed.

## Run the baseline (3 tasks × 3 runs, through per-run proxies)

```powershell
node bench/suite/run.mjs --harness pi,tinyloop --tasks ok,ts-add-pipe,ts-fix-test --runs 3 --out baseline-pi --config bench/baseline/pi/suite.config.yaml
node bench/suite/report.mjs bench/results/baseline-pi
```

Then write `bench/results/baseline-pi.md` from `REPORT.md`, including whether pi's prefix stays byte-stable ("Runs with >1 prefix" and `chainStable` in `runs.jsonl`).
