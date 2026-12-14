# LocalSetup — the model server and the machine

Facts as of 2026-12-14, read from the server's launcher and logs. The server belongs to the developer: never restart or reconfigure it unless asked.

## Machine

- Windows 11, RTX 3090 24 GB, 32 GB RAM. Docker (WSL 2, capped at 8 GB in `%USERPROFILE%\.wslconfig`) and VS Code usually run beside the server.
- Node v26.13.0 (checked 2026-12-14; TinyLoop targets `>=22`, stock dsh needs `^24.22.3 || >=26.13.1` and pnpm 11). pnpm not checked.
- .NET: only SDK 10.0.403 / runtime 10.0.14 (2026-12-14). The net8.0 bench fixtures need `DOTNET_ROLL_FORWARD=Major` to run their tests.

## NInfer server

| Item | Value |
|---|---|
| Program | NInfer-3090 v0.25.0, `C:\Users\AhmedHady\App\ninfer-3090\ninfer-rtx3090-windows-x64-0.25.0-rtx3090` |
| Launcher | `run-qwen4.bat`, started by the Task Scheduler task "NInfer Qwen4 (RTX 3090)" (manual start) |
| Model | Qwen4-35B-A3B UD-IQ4_XS with MTP drafting (2 draft tokens), plus an 11.7 GB n-gram file read from NVMe |
| Endpoint | `http://127.0.0.1:8080/v1`, OpenAI- and Anthropic-compatible, no API key |
| Context | 131,072 tokens, int8 KV, one request at a time (`--max-concurrency 1`) |
| Tool calls | `--tolerant-tool-calls` |
| Prefix cache | 6 GiB of pinned host RAM (`--host-context-mib 6144`) plus an on-disk context store in `%LOCALAPPDATA%\ninfer\context-store` |
| Log | `logs\ninfer-qwen4-task.log` in the NInfer folder |

## Measured behaviour

Probe results (usage fields, streaming, thinking switch, tool calls, cache, lanes): `NInferNotes.md`.


- Decode about 250 tokens/s.
- Prefill without a cache hit: a 72K-token prompt about 35 s. With a hit: a 130K-token prompt about 3.4 s.
- Over 3,531 logged requests before the cache fix, effective speed was 19.6 tokens/s because 91% of the time was prefill.
- A checkpoint costs about 63 MiB plus 0.75 MiB per 64 tokens: about 0.9 GB for a 70K conversation, so 6 GiB holds about six.
- Even when the pin succeeds, sessions restored from the context store can fill the tier at start; then turns miss with `no Host room` (`AgentHints/NInferHostTierFullAfterRestore.md`).
- Streamed responses start with an empty chunk before prefill: measure time to the first generated token, not the first byte (`NInferNotes.md`).
- When Windows cannot pin the host cache at start, the log says `prefix reuse is off` and every turn re-reads the whole conversation. Free RAM before starting the server.

## What this means for harness design

- One conversation lane. A second conversation (title generation, sub-agent, side request) can evict the first one's cache.
- The request prefix must stay byte-identical across turns; see `AgentHints/PrefixCacheBreakers.md`.
- Read `usage` from responses for token counts; check the log lines `request: <prompt> prompt + <n> generated tokens; prefill <s> s` for cache behaviour.
