# RepoMap — where things are in dsh

Verified at upstream commit `5cbf6b8d`. Open the package named here, then search inside that folder only. The authoritative group list is `packages/README.md`; each group's README lists its packages.

## Top level

| Path | What it is | Open it? |
|---|---|---|
| `packages/<group>/<pkg>/` | 473 workspace packages, `@deepseek-ai/dsh-<pkg>` | Only the package you need |
| `vendor/` | Vendored Cordis plugin framework (`vendor/cordis`, `vendor/loader`), about 54,000 lines | Rarely |
| `apps/cli` | The `dsh` command; every Node app launches through `dsh --profile <name>` | When running dsh |
| `apps/web`, `apps/desktop*` | Web UI and Electron app | No |
| `python/` | Python SDK that launches `dsh --profile sdk` or `sdk-minimal` | No |
| `native/system` | Node addon; packages only for darwin and linux | No |
| `snapshots/` | Recorded sessions with prompt and schema sidecars | Only the sidecars below |
| `docs/` | Architecture and reference docs (`*.zh.md`, `*.i18n.yaml` are translations: skip) | By name only |
| `benchmarks/` | Performance gates (startup, memory, rendering); no token or task metrics | No |
| `.agents/` | Upstream agent skills and notes | No |
| `website/` | VitePress docs site | No |

## Subsystems

| Subsystem | Location |
|---|---|
| Agent loop | `packages/core/agent-loop/src/agent.ts` (assembly `:296`, stream call `:472`, `prepareCall` `:626`), `index.ts`, `runtime-context.ts` |
| System prompt assembly | `packages/core/system-prompt/src/index.ts` (`SECTION_ORDERS` `:192`, `CONTEXT_ORDERS` `:234`, `orderTools` `:285`), `admission.ts` |
| Tool pipeline | `packages/core/tools/src/` (`pipeline.ts`, `schema.ts`, `batch.ts` — 10 parallel calls at `:24`, `contracts.ts`) |
| File tools | `packages/fs/tool-fs/src/` (`read.ts`: `READ_LIMIT = 2000` at `:16`), `packages/fs/tool-fs-search`, `packages/fs/fs-patch` (no imports; reusable) |
| Shell | `packages/shell/bash-local/src/index.ts` (`maxOutputBytes` 64,000 at `:104`), `tool-bash`, `tool-pwsh`, persistent variants |
| Request context (user-role messages) | `packages/context/*`: `agent-instructions`, `time-context`, `working-directory-context`, `latest-reminder` |
| Compaction | `packages/compaction/compaction-basic`, `compaction-tool-result-pruner`, `compaction-image-offload` |
| Output limiting | `packages/spill/spill-policy`, `packages/util/output-retention` (no imports; reusable) |
| Providers | `packages/llm/llm` (seam), `llm-deepseek` (Anthropic Messages, `src/adapter.ts:130,156`), `llm-pi-ai` (OpenAI-compatible via `@earendil-works/pi-ai ^1.10.0`) |
| Profiles and bundles | `packages/bundle/base/cordis.patch.yml` (`maxInlineTokens: 12500` at `:447`, LLM title plugin at `:68`), `headless`, `web-app`, `sdk-app`, `sdk-minimal` |
| Sub-agents, teams, workflows | `packages/subagent/*`, `packages/team/*`, `packages/workflow/*` |
| MCP | `packages/mcp/*` |
| Repeat-call guard | `packages/guard/repeat-tool-reminder` |
| Tool catalog (all tools, 123 KB) | `docs/tool-catalog.md` — search it, never read it whole |
| Config catalog | `docs/config-catalog.md` — search it |
| Session origins, creating sessions from the Host | dsh origins are only `subagent` / `side` / `rewind`, and `side` is made only by fork (copies history). A fresh linked chat is `ctx.get('sessionController').create({workspaceId or cwd, agentPreset})` + `ctx.get('agents').get(id).followup(...)`; TinyLoop example: `packages/tinyloop/agent-tinyloop/src/session-ops.ts` |
| Pi's compaction (the reference TinyLoop follows) | `node_modules/.pnpm/@earendil-works+pi-coding-a_*/node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/{compaction,utils}.js`; TinyLoop's port: `packages/tinyloop/cli/src/compaction.ts` |

## TinyLoop runtime data (desktop)

`~/.dsh/tinyloop` (`<DSH_HOME>/tinyloop`): `policy.json` (thinking, subagents, todoPlacement, limits), `subsessions.json` (parent links), `runs/<sessionId>/` with `transcript.jsonl`, `requests/`, `context.json` (context meter the ring reads) and `subagent-<label>.jsonl`.

## Measurement sources

The real system prompts and tool schemas sent by recorded sessions are committed as sidecars. They are the ground truth for prompt and schema size without running dsh.

| Composition | Folder | Approx. startup tokens |
|---|---|---|
| `sdk-minimal` | `snapshots/sdk/minimal-image-compaction/` | 280 |
| Headless default | `snapshots/session/text-turn/` | 5,030 |
| Web default | `snapshots/web/fresh-round-trip/` | 8,010 |
| Heaviest recorded | `snapshots/session/advanced-toolchain-scoped/` | 16,720 |

Files in each folder: `system-prompt.expected.md`, `tool-schemas.expected.json`, `session.jsonl` or `session.v4.jsonl` (recorded usage). Counts above use the o200k_base tokenizer as a proxy for Qwen's.
