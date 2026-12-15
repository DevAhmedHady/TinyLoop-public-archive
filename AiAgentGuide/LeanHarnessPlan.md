# Lean local coding-agent harness derived from DeepSeek Harness (dsh): engineering plan

Status: scaffolding started (T0.1 done 2026-12-14). Date: 2026-12-14.
Upstream examined: `/home/claude/deepseek-ai/deepseek-harness`, commit `5cbf6b8d` (version `0.3.0-rc.2`, MIT), read-only.
Working name for the new tool in this document: **TinyLoop** (npm package/CLI `tinyloop`, status folder `.tinyloop/`). The plan text below uses `lean` throughout.

---

## 0. Summary of decisions

1. **Do not fork dsh.** Write a new, small harness (about 2,500 lines of TypeScript, one runtime dependency) and copy in only two standalone dsh modules plus its prompt wording and cache design ideas. Reasons are in section 4.
2. **dsh's problem is size and breadth, not prefix instability.** dsh is deliberately cache-aware: system changes are appended, runtime facts go in user-role messages, tools are sorted by name. Its default composition is simply large: 24 tools and about 5,000 tokens in the headless profile, 33 tools and about 8,000 in the web profile.
3. **dsh already ships a 280-token profile** (`sdk-minimal`: one persona line, a shell tool and `read_image`). A "lean dsh profile" with six tools would land near 1,540 tokens with no code changes, but it still runs a 155-package, 182,000-line dependency closure. It is useful as a baseline, not as the product.
4. **Target for `lean`: about 760 tokens of startup overhead** (213 system + 544 for six tool definitions, measured with a proxy tokenizer), frozen as bytes at process start.
5. **Priority order for the local 3090 setup:** byte-stable prefix first, tool output caps second, few turns third, raw startup size fourth. With prefill at roughly 2,000 tokens/s, 5,000 startup tokens cost about 2.5 s once; a single prefix break at 72K costs 35 s.
6. **The plan executor is the main deliverable** and is harness-agnostic: one fresh, budget-capped conversation per plan step, verification run by the executor (not the model), a git checkpoint per step, and a short status log for Claude.
7. **Decision gate after the baseline phase:** if pi plus the executor wrapper already meets the acceptance numbers, skip the custom loop and keep only the executor. The plan is ordered so that work is not wasted either way.

Estimated effort for one developer: 11 to 16 working days for the core (phases 0 to 4).

---

## 1. Repo map (what dsh actually is)

Size: 8,051 `.ts` files, 473 workspace packages (`packages/<group>/<pkg>`, `vendor/*`, `apps/*`, `native/system`). Everything is a plugin on the vendored Cordis framework (`vendor/cordis`, `vendor/loader`, about 54,000 lines in `vendor/`). A running `dsh` is a plugin tree composed from YAML "bundle" patches (`docs/architecture.md`, sections "Profiles and bundles" and "Application launch").

### 1.1 Apps

| Path | What it is |
|---|---|
| `apps/cli` | The `dsh` command (`@deepseek-ai/dsh`); every Node app launches through `dsh --profile <name>` |
| `apps/web`, `apps/desktop`, `apps/desktop-host`, `apps/desktop-publisher` | Web UI, Electron desktop, its host and publisher |
| `apps/plugin-market-generator` | Plugin market index generator |
| `python/sdk`, `python/sdk-runtime` | Python SDK that launches `dsh --profile sdk` or `sdk-minimal` over JSON-RPC |
| `native/system` | Node addon (Landlock launcher, POSIX flock); platform packages exist only for darwin and linux (`native/system/packages/`) |

### 1.2 Where the requested subsystems live

| Subsystem | Location | Notes |
|---|---|---|
| Agent loop | `packages/core/agent-loop/src/agent.ts` (727 lines), `index.ts` (623), `inbox.ts`, `runtime-context.ts` | Assembly at `agent.ts:296`, context refresh at `:433`, system updates at `:442`, stream call at `:472`, `prepareCall` at `:626` |
| Agent contract | `packages/core/agent/` | The `Agent` handle; the loop is a swappable implementation |
| System prompt assembly | `packages/core/system-prompt/src/index.ts` (869 lines), `admission.ts`, `projection.ts` | Ordered sections (`SECTION_ORDERS`, `index.ts:192`), runtime contexts (`CONTEXT_ORDERS`, `:234`), tool ordering (`orderTools`, `:285`) |
| Tool registry and execution | `packages/core/tools/src/` (4,649 lines: `pipeline.ts`, `schema.ts`, `json-schema.ts`, `batch.ts`), `packages/core/tool-registry-native`, `packages/core/tool-registry-ptc` | Pipeline documented in `docs/tool-execution-pipeline.md`; full tool list in `docs/tool-catalog.md` (123 KB) |
| File tools | `packages/fs/tool-fs` (`read`, `write`, `edit`, `apply_patch`, `read_image`), `packages/fs/tool-fs-search` (`glob`, `grep`), `packages/fs/fs-patch` | |
| Shell tools | `packages/shell/tool-bash`, `tool-pwsh`, `tool-bash-persistent`, `tool-pwsh-persistent`, `bash-local`, `pwsh-local` | Platform-selected: bash on Linux/macOS, PowerShell on Windows |
| Context management | `packages/context/*` (`agent-instructions`, `time-context`, `working-directory-context`, `latest-reminder`, `harness-dev-context`) | All inject user-role messages, not system text |
| Compaction | `packages/compaction/compaction-basic` (1,785 lines), `compaction-tool-result-pruner`, `compaction-image-offload`, `command-compact` | |
| Output limiting | `packages/spill/spill-policy`, `spill-local`, `packages/util/output-retention` | |
| Provider adapters | `packages/llm/llm` (seam, 4,273 lines), `packages/llm/llm-deepseek` (native adapter), `packages/llm/llm-pi-ai` (5,344 lines, wraps `@earendil-works/pi-ai`), `llm-retry`, `token-meter` | See 1.3 |
| Plugin system | `vendor/cordis`, `vendor/loader`, `packages/boot/app-boot`, `packages/boot/plugin-manager`, `packages/boot/plugin-market`, `packages/bundle/*` (profile patches), `packages/extensions/*` | |
| Sub-agents | `packages/subagent/*` (`subagent`, `tool-subagent`, `subagent-spawn-in-process`, `subagent-fork-in-process`, `subagent-claude-code`, `subagent-codex`, `subagent-acp`, `subagent-dsh-sdk`), `packages/team/*`, `packages/workflow/*` | |
| MCP | `packages/mcp/mcp-client` (3,630 lines), `mcp-manager`, `mcp-resources`, `mcp-account` | `mcp-resources` is mounted even in `sdk-minimal` but contributes nothing with no server configured |
| Sessions | `packages/core/session*`, `packages/session/*` (JSONL and SQLite persistence, four format migrations, titles, projections) | Append-only event log is the source of every model request |
| Profiles | `packages/bundle/base/cordis.patch.yml` (576 lines), `headless`, `web-app`, `sdk-app`, `sdk-minimal`, `acp-app` | |

### 1.3 Two facts about the provider layer that shape this plan

- The native DeepSeek adapter speaks **Anthropic Messages**, not OpenAI chat completions: it posts to `${baseURL}/v1/messages` with `anthropic-version: 2023-06-01` (`packages/llm/llm-deepseek/src/adapter.ts:130,156`, default base `https://api.deepseek.com/anthropic` in `config.ts:125`).
- dsh's only OpenAI-compatible path is `llm-pi-ai`, which delegates to **pi's own provider library** `@earendil-works/pi-ai ^1.10.0` (`packages/llm/llm-pi-ai/package.json`). So "dsh's OpenAI-compatible provider layer" and "pi's provider layer" are the same code. Forking dsh gains nothing over pi here.

---

## 2. Measurements

### 2.1 Method and its limits

- dsh was **not executed**. The checkout has no `node_modules`, and it requires Node `^24.22.3 || >=26.13.1` and pnpm 11 (`package.json`); the analysis machine has Node 22.
- dsh commits the real system prompts and tool schemas of recorded sessions as sidecar files (`snapshots/**/system-prompt.expected.md`, `snapshots/**/tool-schemas.expected.json`; policy in `snapshots/AGENTS.md`). These were measured directly.
- Tokenizer: `gpt-tokenizer` (o200k_base), the only BPE vocabulary installable offline here. **It is a proxy.** Qwen's tokenizer will differ, typically within about 15%. Tool schemas were counted as compact JSON; the server's chat template adds its own wrapper text around tools, which only the server can count. Ground truth must come from `usage.prompt_tokens` on the NInfer server (section 7).

### 2.2 Startup overhead by profile

| Composition | Evidence file | System | Tools | Total |
|---|---|---|---|---|
| `sdk-minimal` | `snapshots/sdk/minimal-image-compaction/` | 9 | 269 (2 tools) | **about 280** |
| headless default | `snapshots/session/text-turn/` | 737 | 4,294 (24 tools) | **about 5,030** |
| web default | `snapshots/web/fresh-round-trip/` | 1,302 | 6,712 (33 tools) | **about 8,010** |
| heaviest recorded | `snapshots/session/advanced-toolchain-scoped/` | 6,938 | 9,782 | about 16,720 |

The headless first request adds one user-role runtime-context message (sandbox and approval policy, about 60 tokens; visible in `snapshots/session/text-turn/session.jsonl`).

Largest tool schemas in the web default: `workflow` 738, `schedule_create` 601, `plugin_manager` 526, `bash` 473, `subagent` 392, `subagent_fork` 314, `schedule_edit` 297, `ask_user_question` 290, `apply_patch` 243, `edit` 234. Sub-agent, workflow, schedule, goal, job and plugin tools together are about 4,300 of the 6,712.

Every file-mutating tool and `bash` also carries `sandbox_permissions` and `justification` parameters. Across the six core tools these cost 263 tokens (1,333 with, 1,070 without) and cannot be removed by configuration.

### 2.3 Checking the public claims

| Claim | Verdict |
|---|---|
| "dsh spends about 10,898 tokens to answer OK" | **Plausible, not reproduced.** Recorded first-request usage for the web profile is 7,802 input tokens (`snapshots/web/fresh-round-trip/session.v4.jsonl`: 122 uncached + 7,680 cache read) and 10,000 for `snapshots/web/lifecycle-chrome`. The headless profile is about half that. |
| "dsh relies heavily on provider prompt caching" | **Confirmed by design.** Every package README carries a "KV Cache effect" section, and the same recording shows 7,680 of 7,802 input tokens served from cache. |
| "3.3x Hermes, 1.8x Claude Code tokens" | **Cannot be verified from code.** Consistent in direction with the tool count and the output caps in 2.4. |
| "dsh-token-saver plugin truncates tool output and condenses grep" | The plugin is **not in this repo**. Built-in equivalents exist but are generous (2.4). |
| Benchmark table (Kimi, OpenCode, Claude Code, pi, Aider) | External; not checkable here. |

### 2.4 Tool output limits in dsh (why tokens per task run high)

| Limit | Default | Source |
|---|---|---|
| Any tool result kept inline | 12,500 estimated tokens | `packages/bundle/base/cordis.patch.yml` (`spill-policy`, `maxInlineTokens`) |
| `read` | 2,000 lines | `packages/fs/tool-fs/src/read.ts:16` |
| `grep` / `glob` | 250 matches / 100 paths | tool descriptions in `snapshots/session/text-turn/tool-schemas.expected.json` |
| bash stdout | 64,000 bytes | `packages/shell/bash-local/src/index.ts:104` |
| persistent shell | 16,000 characters | `docs/config-catalog.md`, `dsh-tool-bash-persistent` |
| Tool-result pruner | 8,192 chars (4,096 head + 1,024 tail) | base patch; **runs only when a compaction trigger fires**, and rewrites earlier results |
| Parallel tool calls per step | 10 | `packages/core/tools/src/batch.ts:24` |

A single `read` or test run can legally add about 12,000 tokens to the conversation. On a 131K window with prefill at roughly 2,000 tokens/s this is the main cost driver, far more than startup overhead.

### 2.5 What changes between turns inside the request

dsh keeps the leading system message and tool list fixed and appends changes. Findings, grouped by effect on a prefix cache:

**Stable by construction**

- Section order is a fixed numeric table, ties broken by name (`system-prompt/src/index.ts:192,307`).
- Tools are sorted by name with a locale-independent comparison (`index.ts:312`), or by an explicit `toolOrder`.
- The working directory is kept out of the system prompt on purpose ("so the cached prefix is the same in every directory", `packages/context/working-directory-context/README.md`).
- Plan mode keeps the tool catalog unchanged "for request-cache stability" (`packages/bundle/base/cordis.patch.yml`, `plan-mode` section text).
- No timestamp, git status, directory listing or environment block is placed in the system prompt in any profile examined.

**Append-only (do not break the prefix, but add tokens and extra message roles)**

| Source | What is appended | Where |
|---|---|---|
| System-section changes | A later system message with replacement notices; on hand-declared OpenAI-compatible routes it becomes a user message wrapped in `<system-reminder>` | `system-prompt/src/admission.ts`; `packages/llm/llm-pi-ai/README.md` |
| Runtime context | User-role snapshot when cwd, sandbox or approval policy changes | `agent-loop/src/runtime-context.ts` |
| `time-context` | A timestamp message **per step** (mounted by `sdk-app` and the web presets, not by `base` or `sdk-minimal`) | `packages/context/time-context/README.md` |
| `latest-reminder` | Date line per user turn (chat preset) | `packages/context/latest-reminder/README.md` |
| `agent-instructions` | `AGENTS.md` chain as a user message, up to 65,536 bytes per chain, plus more when the agent enters deeper directories | `packages/context/agent-instructions/README.md` |
| Skill catalog, todo reminders, repeat-call reminders, goal rounds | User-role messages | `packages/skill/tool-skill`, `packages/todo/tool-todo`, `packages/guard/repeat-tool-reminder`, `packages/goal/*` |

**Real prefix breakers**

| Event | Effect | Where |
|---|---|---|
| Compaction | Invalidates from the first replaced token **and rebuilds the system head** | `packages/compaction/compaction-basic/README.md`, "KV Cache effect" |
| Tool-result pruning | Rewrites earlier tool results | `packages/compaction/compaction-tool-result-pruner/README.md` |
| Tool set change on an OpenAI-compatible route | Hand-declared routes receive "the complete current tool list at the start of each request", so an MCP server connecting, a deferred tool loading or a plugin reload changes the prefix | `packages/llm/llm-pi-ai/README.md`, limitations |
| Model or provider switch | New request series | `docs/architecture.md`, "Turn flow" |
| Image offload | Rewrites history at the first changed image | `packages/compaction/compaction-image-offload` |

**Extra conversation lanes (interleaving risk for a single-slot server)**

- LLM title generation: `session-title-first-prompt-llm`, mounted in `base` (`cordis.patch.yml:68`). `sdk-minimal` uses the non-LLM fallback title.
- Sub-agents: `spawn` children have their own prompt and tools; `fork` children share the parent prefix.
- Compaction summarizer: reuses the conversation's own system head and tools, so it extends the same lane.
- Experimental auto-review, workflows and agent teams.

**Not verified:** whether `pi-ai` serializes the request body byte-identically across turns. JavaScript property order makes this likely; it needs the wire test in section 7.

---

## 3. Keep / remove / rewrite

"Rewrite" means reimplemented small in `lean`, using the dsh design or wording as reference. "Copy" means the file is taken under MIT with attribution.

| dsh component | Decision | Reason |
|---|---|---|
| Cordis plugin runtime, loader, HMR, bundles, profiles (`vendor/*`, `packages/boot/*`, `packages/bundle/*`) | Remove | The whole composition mechanism exists to make 470 packages swappable. Six fixed tools need a function table. |
| Agent loop (`packages/core/agent-loop`) | Rewrite, about 250 lines | Coupled to sessions, projections, scopes, inbox and events. Keep the idea: one step = one request plus its tool calls. |
| System prompt service (`packages/core/system-prompt`) | Rewrite as one frozen string | Admission, retirement and scoped layers solve multi-plugin problems `lean` does not have. Keep three rules: fixed order, no runtime facts in system text, changes are appended never edited. |
| Tool pipeline (`packages/core/tools`) | Rewrite, about 150 lines | Keep: unknown-tool error that lists callable tools (`contracts.ts:408`), argument validation before dispatch. Drop approval, presentation, scopes. Run tool calls sequentially. |
| `read`, `write`, `edit` (`packages/fs/tool-fs`) | Rewrite, reuse wording | Implementations depend on the fs seam, sandbox and attachments. Descriptions are already short; drop `sandbox_permissions` and `justification`. |
| `apply_patch` and `packages/fs/fs-patch` | Copy `fs-patch` (350 lines, no imports), keep the tool **off by default** | A second edit format costs 243 tokens and gives a small model two ways to fail. Evaluate in the benchmark. |
| `grep`, `glob` (`packages/fs/tool-fs-search`, `packages/util/ripgrep`) | Rewrite over ripgrep | Reuse the "matches capped, rest saved to a file" pattern with much lower caps. |
| Shell tools (`packages/shell/*`) | Rewrite one `shell` tool | Fresh process per call, PowerShell on Windows as dsh does. No background jobs, no persistent PTY (`node-pty` dependency), no `description` parameter. |
| `read_image` | Remove | Not needed for the executor. |
| Output limiting (`packages/spill/*`, `packages/util/output-retention`) | Copy `output-retention` (460 lines, no imports) or rewrite; keep the spill-to-file idea | Cap **when the result is produced**, at about 2,000 tokens, with a note naming the file that holds the rest. |
| Tool-result pruner | Remove | It rewrites history. Capping at write time makes it unnecessary. |
| Compaction (`packages/compaction/compaction-basic`) | Rewrite, optional, off in executor mode | Reuse the summarization instruction text. New design in 3.2. |
| `working-directory-context`, runtime context | Keep the idea | cwd goes in the first user message, never in the system prompt. |
| `time-context`, `latest-reminder`, `harness-dev-context` | Remove | Per-step timestamps are pure token cost for this use. |
| `agent-instructions` (AGENTS.md loading) | Rewrite as opt-in, capped at 2,000 characters | Default off: Claude's plan step carries the instructions. |
| Repeat-call guard (`packages/guard/repeat-tool-reminder`) | Rewrite, about 40 lines | Valuable against loops on a small model. Thresholds 3, 5, 8 as in the base patch. |
| Provider layer (`packages/llm/*`) | Rewrite one client, about 300 lines | See section 5. `pi-ai` is not adopted: its installed tree is about 112 MB for one endpoint, and byte control of the request matters more than provider breadth. |
| Retry (`packages/llm/llm-retry`) | Rewrite minimal | Local server: retry connection errors only. |
| Sessions, persistence, migrations, projections, SQLite query | Remove | One append-only JSONL transcript per step is enough. |
| Titles (`packages/session/session-title*`) | Remove | Side requests on a single-slot server. |
| Sub-agents, teams, workflows, goals, schedule, jobs, todo | Remove | Extra lanes and about 4,300 tokens of schemas. The plan file replaces todo and goal. |
| MCP (`packages/mcp/*`) | Remove; later opt-in flag | Tool list must be final before the first request; never change it mid-run. |
| Skills, connectors, web search/fetch, LSP, browser and computer use, documents, IM, webhooks | Remove | Out of scope. |
| Sandbox, approval, permission presets | Remove | bwrap, Landlock and Seatbelt back ends are not for Windows. Replace with a git worktree, an allowed-path check and a small command deny-list (section 6). |
| Web UI, desktop, ACP, SDK server, Python SDK, telemetry, account sign-in, credentials | Remove | |
| Per-package "Model Experience / Token effect / KV Cache effect" README convention | Keep as a habit | One `PROMPT.md` in `lean` that states exactly what the model sees. |

### 3.1 The fixed prefix

Draft, measured at **213 tokens system + 544 tokens tools = about 757** (proxy tokenizer; characters / 3.5 gives about 1,000, still under the 1,500 limit).

- System prompt: about ten short rules. Do exactly the task, read before editing, `edit` for existing files, keep shell output small, output may be truncated, run the given verification, stop and say why when blocked, end with a short summary.
- Six tools in a fixed order: `read(path, offset?, limit?)`, `write(path, content)`, `edit(path, old_string, new_string, replace_all?)`, `grep(pattern, path?, glob?)`, `glob(pattern)`, `shell(command, timeout_s?)`. Per-tool cost: read 100, write 74, edit 120, grep 105, glob 63, shell 86.
- The prefix is built once at process start into one string, hashed (SHA-256) and logged. Nothing variable is interpolated: no date, cwd, OS version, model name, repository name or git state. The OS and shell are stated as a fixed fact of the build ("Windows, PowerShell").
- Changing the prompt or a tool description is a release event with a new prefix hash, not a runtime option.

### 3.2 Context rules

1. Requests are strictly append-only within a conversation. Request N+1 begins with the exact bytes of request N's messages.
2. Tool results are capped when created (read 400 lines or 12 KB; grep 100 matches at 200 characters per line; glob 200 paths; shell last 200 lines or 8 KB; global cap about 2,000 tokens). The truncation note says what was cut and how to get it: `[truncated: lines 1-400 of 2,310; read again with offset=401]`, or the path of the saved full output.
3. Each conversation has a hard token budget (default 24,000; configurable). In executor mode, reaching it fails the step with `budget_exceeded` instead of compacting. A step that needs more is a planning error for Claude to fix.
4. Compaction for chat and desktop mode. **Changed 2026-12-15 (developer: "same concept as Pi")**: the summary is a **separate request** (summarizer system prompt, no tools, thinking off, older messages serialized with tool results cut to 2,000 chars, previous summary updated, read/modified file lists appended), not an instruction appended to the conversation. The original in-conversation design failed in practice: on an already oversized conversation with tools attached the model called tools or answered empty, a weak fallback summary replaced the history, and runs looped into `max_turns`. Trigger: before a request when context > window − 16,384 (Pi's `reserveTokens`); keep about the last 20,000 tokens verbatim, cut only at user/assistant messages; a context-overflow error compacts and retries once; a failed summary never replaces history. New conversation = `[frozen prefix][summary as user message][kept tail]`. Code: `packages/tinyloop/cli/src/compaction.ts`, `loop.ts`.
5. One lane: no titles, no sub-agents, no background summarizer. Any future side request must be behind a flag. (Exceptions since 2026-12-15: the compaction summary request in rule 4, and the opt-in `subagent` tool.)
6. Desktop turns have **no per-message turn cap** (developer decision 2026-12-15, like Pi; `maxTurns` 0 = none). A reply ends at a final message, a guard (repeat, stuck after 8 turns without a new file change, read or command), the wall clock, or Stop. Plan steps in executor mode keep their `max_turns`.

---

## 4. Fork strategy

### 4.1 Options

**A. Hard fork of the monorepo, then delete.**
The smallest shipped composition, `sdk-minimal`, pulls 155 workspace packages and about 182,000 lines through declared dependencies (computed from `package.json` files; it includes MCP, OpenTelemetry, typert RPC, settings, four session-format migrations and office-document support). The build needs Node 24.22 or newer, pnpm 11, three TypeScript project faces and dozens of `verify-*` gates (`AGENTS.md`). The README states "THERE WILL BE COMPATIBILITY-BREAKING CHANGES", so merging upstream would be constant work. Rejected.

**B. Extract only the core packages into a small repo.**
The closure of `agent-loop` plus `llm-pi-ai` is 34 packages and about 44,000 lines, including the session store, projections, storage domain, scopes, typert protocol, credentials and authorization. Every tool package additionally injects `fs`, `sandbox`, `workingDirectory` and `systemPrompt` services. The result would be a private Cordis application with no upstream to follow. Rejected.

**C. New minimal harness that reuses selected modules.** Recommended.
About 2,500 lines, one runtime dependency (`yaml`) plus the ripgrep binary, Node 22 LTS. Reused from dsh under MIT: `packages/fs/fs-patch` and `packages/util/output-retention` (both import nothing), tool description wording, the compaction instruction, the unknown-tool and repeat-call messages, and the cache rules in 3.1 and 3.2.

**D. No code: a lean profile on unmodified dsh.** Baseline only.
`sdk-minimal` plus a patch file that swaps the provider to `llm-pi-ai` and enables `read`, `write`, `edit`, `glob`, `grep`. Estimated 1,540 tokens (207 for the matching prompt sections + 1,333 for six schemas). It cannot drop the sandbox parameters, cannot lower every cap, and runs the full runtime. Worth half a day in phase 0 as a comparison point; the patch in appendix A is untested.

### 4.2 License

- dsh is MIT (`LICENSE`, "Copyright (c) 2026 DeepSeek"). Copied files need the copyright and permission notice kept; add a `NOTICE` file naming the upstream commit.
- `THIRD_PARTY_NOTICES.md`: direct runtime dependencies are overwhelmingly MIT, Apache-2.0, BSD and ISC. Exceptions are irrelevant to option C: `@deepseek-ai/libreoffice-kit` (MPL-2.0), `@anthropic-ai/claude-agent-sdk` (proprietary terms), and dev-only `eslint-plugin-sonarjs` (LGPL-3.0) and `lightningcss` (MPL-2.0). The first-party native addon is BSD-3-Clause. None of these are taken.
- `@earendil-works/pi-ai` is MIT, should it ever be wanted.

### 4.3 Build on Windows

- Option C: `npm install`, `tsc`, run with Node 22. No native modules. ripgrep is a single `rg.exe`.
- Options A and B: `node-pty`, `koffi` and `sharp` native modules are in the minimal closure, and the native addon publishes no win32 package. dsh's own docs suggest WSL 2 when "native dependency compilation or filesystem permissions obstruct Windows development" (`docs/development.md`).

### 4.4 Language

TypeScript is recommended because the reused code and the pi comparison are both in that ecosystem. C# on .NET 8 is a legitimate alternative: the design below is small enough to write in either, a single-file executable is easier to distribute on Windows, and only the two copied modules would need porting. This is a preference call for the owner; nothing else in the plan depends on it.

---

## 5. Provider layer for NInfer

### 5.1 Request

- `POST http://127.0.0.1:8080/v1/chat/completions`, `stream: true`, `tools` always present and identical, `tool_choice: "auto"`.
- Body layout: the frozen prefix (system message and tools JSON) is a constant string. Each later message is serialized **once**, stored as a string, and the body is built by joining stored strings. Earlier bytes are therefore never re-serialized.
- Assistant messages are replayed exactly as received: `content`, and `tool_calls` with the server's `id` and the **original `arguments` string**. Never parse and re-stringify arguments for the replay.
- Sampling parameters are fixed per run and come from config. No `user` field, no request ids, nothing time-dependent in the body.
- `stream_options: {include_usage: true}` to read `prompt_tokens`, `completion_tokens` and, if the server reports it, cached tokens. Whether NInfer supports this is to be checked in phase 0; fall back to a non-streamed usage read or to log parsing.
- No API key is needed. Note for the dsh baseline only: `pi-ai`'s OpenAI client insists on a key or an `Authorization` header, so a placeholder is required there (`packages/llm/llm-pi-ai/README.md`, limitations).
- Before every request, assert that the new body starts with the previous request's message bytes and that the prefix hash is unchanged. A failed assertion is a bug and aborts the run.

### 5.2 Thinking

- `pi-ai` knows two Qwen switches: `thinkingFormat: "qwen"` sends `enable_thinking`, and `"qwen-chat-template"` sends `chat_template_kwargs.enable_thinking` (`pi-ai` 1.10.0 `dist/api/openai-completions.js:577-588`; names listed in `packages/llm/llm-pi-ai/src/catalog.ts:108,110`). Which one NInfer accepts is unknown.
- Make thinking a config value (`off` | `on`), fixed for a whole run. Benchmark both. Do not replay reasoning text in history unless the server requires it.
- Cache consequence to measure: if the chat template drops earlier thinking when it re-renders history, the cache can only match up to the start of the last assistant message, and that message is prefilled again. This is small, but it must show up as expected in the logs.

### 5.3 Qwen tool-call issues

What the repo contains: nothing Qwen-specific for tool calls. dsh expects structured `tool_calls` from the server. On the `pi-ai` path, invalid arguments fail the whole attempt with `INVALID_TOOL_ARGUMENTS` and the request is retried (`packages/llm/llm-pi-ai/README.md`, "Provider response"). Later system messages are converted to user messages for hand-declared routes, which matters because Qwen-style templates accept a system message only at the start.

Defences in `lean`:

1. Accept `arguments` as a string or an object.
2. On a JSON parse failure, try one cheap repair (strip code fences, trailing commas, a truncated closing brace). If it still fails, return a tool error that states the expected parameters. Do not regenerate the turn.
3. If `tool_calls` is empty but the text contains `<tool_call>...</tool_call>` or a bare JSON object with `name` and `arguments`, parse it as a call. This is a fallback for whatever `--tolerant-tool-calls` misses.
4. Unknown tool name: error listing the six valid names.
5. Execute calls sequentially in the order given; cap at four per turn.
6. `finish_reason: "length"` during a tool call: discard the partial call and ask the model to repeat it in smaller pieces (for `write`, suggest writing the file in parts via `edit`).
7. Empty assistant turn (no text, no call): one nudge, then fail the step.
8. Never send a system message after the first one. All later harness notes are user messages or tool results.
9. `edit` matching on Windows: compare with line endings normalized, preserve the file's original endings and BOM on write. This is the most common cause of "old_string not found" loops on CRLF repositories.

### 5.4 Anthropic endpoint

NInfer also exposes an Anthropic-compatible API, and dsh's native adapter speaks that protocol, so `sdk-minimal` with `DEEPSEEK_BASE_URL=http://127.0.0.1:8080` might work with no provider change. Untested. It would also send `x-deepseek-harness-*` headers and `anthropic-beta` values (`docs/deepseek-llm-api-wire-extensions.md`). `lean` implements only the OpenAI route in the first version.

---

## 6. Plan executor mode

### 6.1 Principle

The model never carries state between steps. Claude's plan file and the executor's status log are the only memory. Each step is a fresh conversation that shares only the frozen prefix, which the server has cached.

### 6.2 Plan file

YAML, written by Claude, checked into the work branch or passed by path.

```yaml
plan: add-audit-log
repo: .
defaults:
  max_turns: 25
  token_budget: 24000
  repair_attempts: 2
  on_fail: stop            # stop | skip
steps:
  - id: s01
    title: Add AuditEntry entity
    instructions: |
      Create src/Domain/AuditEntry.cs with properties Id (Guid), At (DateTimeOffset),
      Actor (string), Action (string). Follow the style of src/Domain/Patient.cs.
    read_first: [src/Domain/Patient.cs]
    allowed_paths: ["src/Domain/**"]
    verify:
      - dotnet build src/Domain --nologo -v q
  - id: s02
    title: Register DbSet
    depends_on: [s01]
    instructions: ...
    allowed_paths: ["src/Infrastructure/AppDbContext.cs"]
    verify:
      - dotnet build --nologo -v q
```

Rules for the plan author, to be shipped as `PLAN_FORMAT.md` and handed to Claude:

- One step changes a few files and has a verification command that runs in under two minutes.
- Instructions name exact paths and symbols. No "investigate" steps for the local model.
- Anything the step needs to know from earlier steps is written into the step, not assumed.

### 6.3 Step run

1. Pre-check: clean git tree, on the run branch `lean/<plan>`. Record `HEAD`.
2. Build the first user message, deterministically: step title and instructions, the working directory, the `read_first` paths (paths only, the model reads them), the verification commands, and at most 600 characters of notes from the previous dependent steps.
3. Run the loop until the model sends a final message without tool calls, or `max_turns`, the token budget or the wall-clock limit is hit.
4. The **executor** runs each `verify` command itself. The model's claim of success is not trusted.
5. Scope check: `git diff --name-only` must fall inside `allowed_paths`.
6. On a verify or scope failure: append the last 60 lines of output to the same conversation and continue, up to `repair_attempts` times.
7. Success: `git add -A`, commit `lean(<plan>): <step id> <title>`, write the status line.
8. Failure: save the diff as `step-<id>.failed.patch`, `git reset --hard` to the recorded `HEAD`, write the status line, then stop or skip per `on_fail`.

### 6.4 Status log

Directory `.lean/runs/<run-id>/`:

- `status.jsonl`: one record per step with id, result (`ok`, `verify_failed`, `scope_violation`, `budget_exceeded`, `max_turns`, `model_error`), turns, prompt tokens, cached tokens, output tokens, seconds, files changed, verify exit codes, commit hash, and the model's final message cut to 300 characters.
- `STATUS.md`: the same as a table of one line per step, plus a "needs attention" section with the failing step's last verify output (60 lines). This is the file Claude reads to re-plan.
- `step-<id>.jsonl`: full transcript, for debugging only.
- `out/`: full tool outputs that were truncated in the conversation.

Commands: `lean run plan.yaml`, `lean run plan.yaml --from s07`, `lean step plan.yaml s07`, `lean status`. Exit code 0 when all steps pass, 2 when stopped on a failure, 3 on an infrastructure error. Re-running skips steps already `ok` whose commit is still an ancestor of `HEAD`.

### 6.5 Drift guards

- Hard limits per step on turns, tokens and time.
- Repeat-call detector: the same tool with the same arguments three times in a row adds a warning; five times fails the step.
- No-progress detector: eight turns with no file change and no new command fails the step.
- A step that fails twice across runs is marked `needs_claude` and is never retried automatically.
- Shell deny-list by default: `git push`, `git reset --hard`, `git clean`, recursive deletes outside the repository, package publish commands. Run inside a dedicated git worktree.

### 6.6 Back ends

The executor talks to an interface with one method: run a conversation from a first user message under given limits and return the transcript and usage. Implementations: the built-in loop (default), and thin adapters that launch `pi` or `dsh --profile headless --json` as a child process per step. The adapters are needed for the benchmark anyway and they keep the decision gate in section 8 real. pi's exact non-interactive flags were not checked in this work.

---

## 7. Benchmark and acceptance

### 7.1 What the repo offers

- `benchmarks/` holds performance gates (startup time, session open, browser rendering, memory). Its rules forbid recorded sessions and network services (`benchmarks/AGENTS.md`). It does not measure tokens or task success. **Not usable** for this purpose.
- `BENCHMARK.md` only points to the Python SDK's minimal example (`python/sdk/examples/minimal.py`), which is how to drive stock dsh in an external benchmark.
- `snapshots/` sidecars give static prompt and schema sizes (section 2).

### 7.2 Measurement rig

A transparent logging proxy on `127.0.0.1:8081` forwarding to `:8080`. It writes every request body and response usage to disk without changing a byte. Every harness under test points at the proxy, so `lean`, pi and dsh are measured identically. About 100 lines.

From the captured bodies, a script computes per request: prefix hash, whether the previous request's messages are a byte prefix of this one, body size, and the server-reported token counts.

### 7.3 Tests

| Test | How | Pass |
|---|---|---|
| Startup tokens | Send "Reply with OK" through each harness; read `usage.prompt_tokens` from NInfer | `lean` at most 1,500; target at most 900 |
| "OK" cost | Same request, total tokens | Startup + at most 30 |
| Prefix stability | Scripted 20-turn conversation with tool calls | One prefix hash for the whole run; every request extends the previous one byte for byte |
| Cache behaviour | Match proxy timestamps to NInfer log lines for prefill time and reused tokens | From turn 2 on, at least 95% of prompt tokens reused; prefill under 1 s for contexts under 32K |
| Cross-step reuse | Run three plan steps in a row | Each new conversation reuses the frozen prefix |
| Lane interference | Run a conversation, send an unrelated request, continue | Record whether the first lane is still cached; this sets the rule for side requests |
| Task suite | 12 small tasks with a verify command each, in fixture repositories: 4 .NET, 4 Angular/TypeScript, 4 generic (rename, add test, fix failing test, config change). Three runs each, same model and sampling | See below |
| Long run | A 50-step plan on a fixture repository | Completes unattended; no step exceeds its budget; status log complete |

Task-suite metrics per harness: solved rate, prompt tokens per solved task (cached and uncached reported separately), output tokens, model calls per task, wall time, total prefill seconds.

Acceptance against pi on the same tasks: solved rate not lower; tokens per solved task at most 110% of pi's; wall time not higher. If `lean` cannot meet this, apply the decision gate.

### 7.4 Phase 0 probe of NInfer

Before any harness code, a script answers: does `stream_options.include_usage` work; are cached tokens reported; how are tool calls returned for well-formed and malformed model output; which thinking switch is accepted; when are cache checkpoints created and evicted. Results go into `docs/ninfer-notes.md` and adjust section 5.

---

## 8. Roadmap

| Phase | Work | Milestone | Days |
|---|---|---|---|
| 0. Baseline | Logging proxy; NInfer probe; pi baseline on 3 tasks; optional lean dsh profile (appendix A) | Numbers for pi (and dsh) on this machine; NInfer notes written | 1.5 to 2.5 |
| 1. Core | Frozen prefix, chat-completions client, six tools with caps, loop, transcript, `lean chat` and `lean dump-request` | Startup, "OK" and prefix-stability tests pass | 3 to 4 |
| 2. Executor | Plan parser and validation, step runner, verify, git checkpoints, status log, resume, `PLAN_FORMAT.md` | A 10-step plan runs unattended on a fixture repository | 3 to 4 |
| 3. Benchmark | Task suite, pi and dsh adapters, report script | Comparison table; go or no-go on the custom loop | 2 to 3 |
| 4. Hardening | Tool-call repair, guards, Windows process-tree kill and timeouts, CRLF and BOM handling, deny-list, 50-step run | Long-run test passes | 2 to 3 |
| 5. Optional | Opt-in AGENTS.md, compaction for chat mode, `apply_patch`, MCP at startup, Anthropic route, a Claude Code command that calls `lean run` and reads `STATUS.md` | As needed | 2 to 4 |

**Decision gate after phase 0, and again after phase 3.** If pi already meets the acceptance numbers, phase 1 shrinks to the pi adapter and the project becomes "executor on top of pi". Phases 2 and 3 are needed in both cases.

### Top risks

1. **Building what pi already is.** The benchmark claims pi at about 1,474 startup tokens and six calls per task. Mitigation: the decision gates, and the back-end interface in 6.6.
2. **NInfer cache semantics are assumed, not known.** Checkpoint timing, eviction, and how re-rendered history compares with generated tokens decide whether the append-only design gets the 3.4 s behaviour. Mitigation: phase 0 probe before design freeze.
3. **Qwen tool-call reliability over long runs.** Mitigation: 5.3, small steps, executor-side verification, reset on failure.
4. **Plan quality.** Steps that are too large hit the budget. Mitigation: `PLAN_FORMAT.md`, plan validation (`lean check plan.yaml`), `budget_exceeded` reported clearly so Claude splits the step.
5. **Windows details.** PowerShell quoting, CRLF, BOM, orphaned child processes, long paths. Mitigation: phase 4, .NET and Angular fixtures in the suite.
6. **Unsandboxed shell.** Mitigation: worktree, allowed-path check, deny-list, commit per step, never push.
7. **Token numbers here are proxies.** Mitigation: all acceptance thresholds use NInfer's own counts.
8. **Host memory.** A 6 GiB pinned cache next to Docker and an editor on 32 GB. The 24K step budget keeps a checkpoint near 345 MiB (63 + 24,000/64 x 0.75), so many fit; long interactive sessions are the risk, not executor steps.

---

## 9. What could not be verified

- dsh was not built or run; wire bytes come from committed sidecars, not from a live request.
- Token counts use o200k_base as a stand-in for the Qwen tokenizer and exclude the server's chat-template wrapper.
- The 10,898-token, 3.3x and 1.8x claims, the external benchmark table and the community token-saver plugin.
- Every NInfer behaviour beyond what was stated in the brief.
- Whether `pi-ai` request bodies are byte-stable across turns; pi's CLI flags.
- The profile patch in appendix A (never booted), including whether `llm-pi-ai` needs credential services that `sdk-minimal` does not mount.
- How dsh's file locking behaves on Windows given that the native addon ships no win32 package; the `sdk-minimal` README does claim Windows support through PowerShell.

---

## Appendix A. Untested lean profile for stock dsh (baseline only)

Starting point: `packages/bundle/sdk-minimal/cordis.patch.yml`. Applied with `dsh --profile sdk-minimal --patch lean.patch.yml`. Row syntax follows the snapshot compositions (for example `snapshots/session/text-turn/cordis.yml`). A patch replaces a row's whole config.

```yaml
- id: llm-deepseek
  disabled: true

- id: tool-fs
  name: '@deepseek-ai/dsh-tool-fs'
  config:
    read: true
    readImage: false
    write: true
    edit: true
    applyPatch: false
    readLimit: 400

- id: system-prompt
  name: '@deepseek-ai/dsh-system-prompt'
  config:
    includeHarnessIdentity: false
    includeRuntimeContext: false
    personaPrefix: 'You are a coding agent. Do exactly the task. Verify with the given command.'

- id: compaction-basic
  name: '@deepseek-ai/dsh-compaction-basic'
  config:
    auto: false

- insert:
    - id: llm-pi-ai
      name: '@deepseek-ai/dsh-llm-pi-ai'
      config:
        providers:
          ninfer:
            api: openai-completions
            baseURL: http://127.0.0.1:8080/v1
            apiKeyEnv: NINFER_API_KEY        # any placeholder value
            models:
              - id: qwen4-35b-a3b            # use the id NInfer reports
                contextWindow: 131072
                maxTokens: 8192

    - id: tool-fs-search
      name: '@deepseek-ai/dsh-tool-fs-search'
      config:
        sampleOverCapGlobResults: false
        globMaxResults: 100
        grepMaxMatches: 100
```

Expected overhead: about 1,540 tokens with the default `bash` tool, less with the persistent shell that `sdk-minimal` already mounts (188 tokens instead of 473). Open points: the SDK client must select provider `ninfer`; the persistent PowerShell output cap stays at 16,000 characters unless `maxOutputChars` is set on `persistent-pwsh`.

## Appendix B. Proposed `lean` source layout

```
src/
  main.ts                  CLI: chat | step | run | status | check | dump-request
  prefix.ts                frozen system prompt and tool definitions, hash
  loop.ts                  one conversation under limits
  provider/chat.ts         streaming chat-completions client, append-only body
  provider/toolcalls.ts    argument repair and text fallback
  tools/{read,write,edit,grep,glob,shell}.ts
  tools/cap.ts             truncation and spill-to-file
  guards.ts                repeat-call and no-progress detectors
  executor/{plan,runner,verify,git,status}.ts
  backends/{builtin,pi,dsh}.ts
  transcript.ts
bench/                     proxy, probe, task suite, report
third_party/dsh/           fs-patch, output-retention (MIT, with NOTICE)
PROMPT.md  PLAN_FORMAT.md  NOTICE
```
