# NInfer behaviour measured by the probe (T0.4)

Measured 2026-12-14 against NInfer-3090 v0.25.0, model `Qwen4-35B-A3B`, server started 12:43 local with a **6.00 GiB pinned Host tier**. Probe: `node bench/probe/probe.mjs all` through the logging proxy. Evidence: proxy run `.tinyloop/proxy/probe/` (analysis in `analysis.json` there), raw responses `bench/probe/out/2026-12-14-*.json`, server log `logs\ninfer-qwen4-task.log` req#127–#168 (14:46:34–14:48:31). Server setup and older numbers: `LocalSetup.md`.

## Read this first: the Host tier was full of restored sessions

At start the context store restored 4 old sessions, 5.98 of 6.00 GiB (`context store | ... restored 4 sessions, 5.98 GiB`). After that most requests log `context cache: no Host room for this request's endpoint (N MiB); the next turn resumes from the prompt's checkpoint`, and a new checkpoint is captured only now and then (when something old is evicted). Consequence: **turn N+1 often does not hit turn N**, even with a byte-identical, append-only body. Every cache-miss row below is explained by this, not by the request bytes. Another client also used the server during the day (req#119, 88 messages, 9 tools, thinking medium), which competes for the same tier.

Developer action (not done by agents, see `CLAUDE.md`): free the Host tier, for example by trimming the context store (`--context-store-max-gib`, or clearing old sessions in `%LOCALAPPDATA%\ninfer\context-store`, 184 sessions / 22.7 GiB) before a measuring run. Re-run `node bench/probe/probe.mjs cache lanes evict` afterwards.

## models
`GET /v1/models` → one model, id **`Qwen4-35B-A3B`**, `context_length` 131,072.

## usage (non-streamed)
`usage` = `prompt_tokens`, `completion_tokens`, `total_tokens`, **`prompt_tokens_details.cached_tokens`** (present, also when 0), `completion_tokens_details.reasoning_tokens`. The body also carries a llama.cpp-style `timings` object (`cache_n`, `predicted_ms`, draft counts). The message has `content`, `reasoning_content`, `refusal`, `role`.

## stream
- Without `stream_options`: **no usage at all** in the stream; `[DONE]` is sent.
- With `stream_options: {include_usage: true}`: usage is in the **last chunk** (`choices: []`, also `timings`), after the `finish_reason` chunk; then `[DONE]`. Every other chunk has `usage: null`.
- The first chunk is an empty `{content:"", role:"assistant"}` delta sent **before prefill**, so time-to-first-byte is ~3 ms and says nothing. Time the first non-empty delta instead (the probe's `ttftMs`; the analyzer's `firstByteMs` column is therefore not a prefill measure).

## cache (append-only turns)
Analyzer: `extends-prev` for every turn of both chains (requests 7–8 and 10–11).

| System prompt | Turn | prompt | cached | share | TTFT |
|---|---|---|---|---|---|
| ~4.4K tokens | 1 | 4,462 | 4,449 | 99.7% | 147 ms |
| | 2 | 4,481 | 4,456 | **99.4%** | 90 ms |
| | 3 | 4,500 | 4,475 | **99.4%** | 103 ms |
| ~46K tokens | 1 | 45,978 | 45,965 | 100% | 116 ms |
| | 2 | 45,997 | 45,965 | **99.9%** | 166 ms |
| | 3 | 46,016 | 45,965 | **99.9%** | 196 ms |

Turn 1 hits because the aborted first probe run had sent the same prompts minutes earlier. Without a hit the 45,978-token prompt took **17.8 s (2.6K tokens/s prefill)**; with a hit TTFT is 0.1–0.2 s and the restore of a 603 MiB checkpoint takes 49 ms (log: `resumed at 45965 of 45978 prompt tokens (603 MiB restored in 49.0 ms)`). Checkpoints sit ~13 tokens before the prompt end (the generation prompt), so the generated tokens and the new user message are prefilled again each turn: small.

## replay (assistant message replayed verbatim)
- Thinking off: the model answered in text instead of calling `read` (no tool call to replay).
- Thinking on: one call `read({"path":"notes.txt"})`, id `call_c898634d4bf0219a`, replayed with the original `arguments` string; turn 2 prompt 3,159 = turn 1 prompt 3,117 + 42.
- **Cached tokens were 0 on both turn 2s**: the log shows `no Host room` for every one of these requests, so no checkpoint existed to hit. Whether the template drops earlier reasoning (§5.2) is **not determinable** from this run; re-run `replay` with a free Host tier and compare `cached` with turn 1's prompt.

## tools (raw responses in `bench/probe/out/2026-12-14-tools.json`, T4.1 fixtures)
- Shape: streamed `delta.tool_calls[{index, id: "call_<16 hex>", type: "function", function: {name, arguments}}]`, **`arguments` is a JSON string**, sent whole in one delta; `finish_reason: "tool_calls"`.
- `simple`, `multiline-edit` (newlines and quotes escaped correctly): one valid call each.
- `two-calls`: asked for two reads in one reply, got **one** call. Parallel calls were not produced.
- `windows-path`, `big-content`: plain-text refusals / questions, no call (`finish_reason: stop`).
- `quotes-braces`: **tool call written as text** (`[Attempt 1] Tool call: edit ...`) with `finish_reason: stop`: the text-fallback case of §5.3.
- Six raw responses saved (3 structured calls, 3 text-only incl. one text-format call).

## thinking
| Request field | reasoning | completion tokens |
|---|---|---|
| none (template default) | yes, in `reasoning_content` | 17 (13 reasoning) |
| `enable_thinking: false` (top level) | none | 4 |
| `chat_template_kwargs: {enable_thinking: false}` | none | 4 |
| `chat_template_kwargs: {enable_thinking: true}` | yes | 17 |

**Both switches work; the default is thinking ON.** Reasoning arrives in `reasoning_content`, never as `<think>` in `content`. The server log labels the request `thinking off` / `thinking template default`.

## lanes (10K conversation A, unrelated B requests in between)
A turn 4 after **1** and after **3** unrelated 4.4K requests: prompt 14,969, cached 14,908 (99.6%), TTFT ~190 ms. Side requests did not evict A's checkpoint here. But A turns 2 and 3 (direct follow-ups) were **misses** (0 cached, ~6 s each) because of the full tier; A's 14,908-token checkpoint was captured only during turn 3.

## evict (conversation grown by ~12K tokens per turn to 83K)
| Turn | prompt | cached | TTFT |
|---|---|---|---|
| 1 | 11,930 | 0 | 4.6 s |
| 2 | 23,844 | 0 | 9.2 s |
| 3 | 35,758 | 0 | 13.9 s |
| 4 | 47,672 | 11,918 | 13.9 s |
| 5 | 59,586 | 11,918 | 18.7 s |
| 6 | 71,500 | 59,580 | 4.8 s |
| 7 | 83,414 | 59,580 | 10.4 s |

Log: captures only at turns 3 (11,918), 5 (59,580) and 7 (83,408); the tier stayed at 5.96–6.00 GiB. No explicit eviction line was printed; the only release lines are `released 1 superseded checkpoint(s) of this conversation (63 MiB) for its endpoint`. A 59,580-token checkpoint is 762 MiB, restored in 61 ms. Prefill without a hit: ~2.55K tokens/s at every size.

## Consequences for M1
- Request fields (match `src/config.ts` defaults, **no change needed**): `stream: true` + `stream_options: {include_usage: true}` (`streamUsage: true`); thinking switch `chat_template_kwargs: {enable_thinking: false}` (`thinkingField: chat_template_kwargs`; the top-level field also works). Always send the switch: omitting it means thinking on. Sampling: not probed (the probe used temperature 0); keep `temperature 0.6, top_p 0.95` until T3.3 compares.
- Read cached tokens from `usage.prompt_tokens_details.cached_tokens`.
- Expect one tool call per turn; handle text-format calls (T4.1 fallback is needed in practice).
- Measure prefill with time to first non-empty delta, not first byte.
- **Cache acceptance numbers (T1.8 ≥ 95% from turn 2, T3.4) are only meaningful with free Host-tier room.** With the tier full, misses come from the server, not the harness; check the log for `no Host room` before blaming the prefix.
- Plan §5.1 open point ("whether NInfer supports `include_usage`") is answered: yes, required for streamed usage.
