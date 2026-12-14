# Tool output size is set in three places

A single tool result can add about 12,000 tokens to a dsh conversation. The limits are spread out:

1. Spill policy, any tool result kept inline: `maxInlineTokens: 12500` in `packages/bundle/base/cordis.patch.yml:447`.
2. Each tool's own limit: `read` 2,000 lines (`packages/fs/tool-fs/src/read.ts:16`), bash 64,000 bytes (`packages/shell/bash-local/src/index.ts:104`), grep 250 matches, glob 100 paths, persistent shell 16,000 characters (`docs/config-catalog.md`).
3. The tool-result pruner, 8,192 characters, which runs only when compaction fires and rewrites earlier results (a prefix breaker).

For the lean harness the plan caps output when the result is produced, at about 2,000 tokens, and never rewrites history (`LeanHarnessPlan.md` §3.2).
