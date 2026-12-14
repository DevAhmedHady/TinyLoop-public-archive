# bench/

Benchmark harness and fixtures (plan §10). Fixtures: the 12 target repos live
in `AiAgentGuide/AgentHints/fixtures/`; this directory holds the runner and
measurement scripts. Nothing here is part of the harness runtime.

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
- `usage.jsonl` — one record per response: time, status, size, and the
  server-reported `usage` (JSON body, or the last SSE chunk carrying it).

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
- Body size and the server-reported `prompt_tokens`, `cached_tokens`,
  `completion_tokens`.

Exit code: 0 when the whole chain is append-only with stable tools, 1 when any
request diverges (the report names the first breaking request and byte), 2 on
bad input. Use it as the pass/fail signal for the §7.3 prefix-stability test.
