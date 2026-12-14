# What breaks the request prefix in dsh

NInfer reuses a cached prefix only when the new request starts with the same bytes. dsh is cache-aware by design (fixed section order, tools sorted by name, cwd kept out of the system prompt, changes appended), but these still break or bypass the prefix:

- **Compaction** invalidates from the first replaced token and rebuilds the system head (`packages/compaction/compaction-basic/README.md`, "KV Cache effect").
- **Tool-result pruner** rewrites earlier tool results.
- **Tool-set changes on OpenAI-compatible routes**: hand-declared routes send the full current tool list each request, so an MCP server connecting, a deferred tool loading or a plugin reload changes it (`packages/llm/llm-pi-ai/README.md`, limitations).
- **Model or provider switch** starts a new request series.
- **Image offload** rewrites history at the first changed image.

Second lanes that can evict a single-slot cache: LLM title generation (mounted in `base`, `cordis.patch.yml:68`), spawned sub-agents, auto-review, workflows, teams.

Append-only additions that keep the prefix but cost tokens: `time-context` per step (web and SDK presets), `latest-reminder`, AGENTS.md chains up to 65,536 bytes, skill and todo reminders.
