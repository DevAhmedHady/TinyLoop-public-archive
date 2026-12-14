# Measure dsh's prompt size from the snapshot sidecars

dsh commits the exact system prompt and tool schemas of each recorded session: `snapshots/**/system-prompt.expected.md` and `snapshots/**/tool-schemas.expected.json` (policy: `snapshots/AGENTS.md`). Recorded usage is in `session.jsonl` / `session.v4.jsonl` in the same folder.

- Use these instead of building and running dsh, which needs Node 24 and pnpm 11.
- The folders for each profile are in `RepoMap.md` § Measurement sources.
- Count with a tokenizer and say which one; o200k_base is only a proxy for Qwen's. Ground truth is `usage.prompt_tokens` from NInfer.
- Schemas were counted as compact JSON; the server's chat template adds its own wrapper text around tools.
