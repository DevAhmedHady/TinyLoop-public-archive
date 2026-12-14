# bench/

Benchmark harness and fixtures (plan §7). Fixture repos for the task suite live
in `bench/fixtures/` (task T3.1); this directory also holds the proxy, the NInfer
probe, the suite runner and results. Nothing here is part of the harness runtime.

Scripts here are plain ESM JavaScript (no build step), run with `node` or the
matching root `package.json` script.

## proxy — logging proxy (T0.2, plan §7.2)

`npm run proxy` (or `node bench/proxy/proxy.mjs`) listens on
`127.0.0.1:8081` and forwards to `127.0.0.1:8080` byte-faithfully. Point a
harness at `http://127.0.0.1:8081/v1` instead of the server directly.

Per run it creates `.tinyloop/proxy/<run-id>/` (override with `PROXY_LOG_DIR`):

- `bodies/NNNN.req` — each request body, verbatim bytes (input for the T0.3
  prefix/byte-prefix analysis).
- `requests.jsonl` — one record per request: time, method, path, headers, body
  file, size.
- `usage.jsonl` — one record per response: time, status, size in bytes,
  `firstByteMs`, `firstTokenMs` and `totalMs` (time to the first response byte,
  to the first generated token, and to the end, measured from the request; NInfer's
  first byte is an empty chunk sent before prefill, so use `firstTokenMs`), and the server-reported `usage` (JSON body, or the
  last SSE chunk carrying it). Records are keyed by `seq` and stay correct when
  requests overlap.

Other env: `PROXY_PORT`, `PROXY_TARGET_HOST`, `PROXY_TARGET_PORT`. Upstream
failure returns HTTP 502 with the error named; nothing else is modified.

## analyze — prefix/token analysis (T0.3, plan §7.2)

`node bench/proxy/analyze.mjs <logDir> [--out <file.json>]` reads one proxy
run and prints a per-request table, writing the same data as JSON
(`<logDir>/analysis.json` by default). Per chat-completions request it
reports:

- SHA-256 of the full body and of the raw `messages` value (extracted as raw
  bytes, never re-serialized).
- The append-only check: the previous request's `messages` serialization minus
  its closing `]` must be a byte prefix of this one, with the next byte `,` or
  end-of-array — messages may only be appended, never edited or dropped.
- Whether the raw `tools` value is unchanged from the baseline request.
- `prefixSha256`: hash of the raw `tools` value plus the raw first message, i.e.
  the frozen prefix (§3.1). A healthy run has exactly one value
  (`prefixHashes` in the JSON report). Divergence offsets are UTF-8 byte offsets.
- `firstByteMs` / `totalMs` from the proxy, as a stand-in for prefill time.
- Body size and the server-reported `prompt_tokens`, `cached_tokens`,
  `completion_tokens`.

Exit code: 0 when the whole chain is append-only with stable tools, 1 when any
request diverges (the report names the first breaking request and byte), 2 on
bad input. Use it as the pass/fail signal for the §7.3 prefix-stability test.

## Shared helpers

`bench/lib/common.mjs`: fixture copies (`<tmp>/repo` as a fresh git repository plus the plan file), starting and stopping a proxy per run, usage totals from a proxy log, and process counts for orphan checks. Every script talks to `NINFER_URL` (default `http://127.0.0.1:8080`) only through its own proxy.

## probe — NInfer behaviour (T0.4)

`node bench/probe/probe.mjs <models|usage|stream|cache|replay|tools|thinking|lanes|evict|all>` with `npm run proxy` running (or `PROBE_BASE=<url>`). Raw responses go to `bench/probe/out/`; the `*-tools.json` files double as T4.1 test fixtures. Findings belong in `AiAgentGuide/NInferNotes.md`.

## fixtures — the task suite (T3.1)

`bench/fixtures/<name>/`: `seed/` (the repository), `plan.yaml` (one TinyLoop step, `repo: ./repo`), `solution.patch`, `README.md`. Twelve tasks: four .NET 8 + xUnit (`net-*`), four TypeScript run directly by Node 22 (`ts-*`), four generic (`gen-*`); plus `ok` (startup cost) and `long-run` (`plan-10.yaml`, `plan-50.yaml`, checked by `check.mjs` against `specs.json`).

On a machine with only a newer .NET (the developer's has only .NET 10), set `DOTNET_ROLL_FORWARD=Major` so the net8.0 test projects run.

`node bench/fixtures/validate.mjs [names] [--skip-dotnet]` checks that verify fails on the seed and passes with the solution (all 12 passed on 2026-12-14 with .NET SDK 8.0.134 and Node 22).

## suite — comparison runs (T0.5, T3.3)

```powershell
node bench/suite/run.mjs --harness tinyloop,pi --tasks all --runs 3 --out suite-2026-12-20 [--config extra.yaml]
node bench/suite/report.mjs bench/results/suite-2026-12-20
```

Each run: fresh fixture copy, own proxy, `tinyloop step … --backend <harness>`, result from the executor's status record. `--config` adds TinyLoop config keys (for example `piCommand`). The report gives solved rate, tokens per solved task (cached and uncached), calls, wall time, prefill (TTFB) and the three acceptance lines against pi.

## acceptance — milestone checks against the live server

| Script | Task | Checks |
|---|---|---|
| `node bench/acceptance/m1.mjs` | T1.8 | startup ≤ 1,500 tokens, "OK" cost, 20-turn append-only chain with one prefix hash, ≥ 95% cached from request 2, TTFT < 1 s under 32K; writes the measured block of `PROMPT.md` |
| `node bench/acceptance/long-run.mjs 10` | T2.7 | 10-step plan unattended |
| `node bench/acceptance/long-run.mjs 50` | T4.5 | 50-step plan unattended, one prefix hash, orphan-process count |
| `node bench/acceptance/m3-cache.mjs` | T3.4 | each new step conversation reuses the cached prefix; lane interference |

Reports go to `bench/results/` (raw proxy logs inside are git-ignored).
