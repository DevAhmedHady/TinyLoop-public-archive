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
