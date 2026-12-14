# dsh's OpenAI-compatible provider is pi's library

- `packages/llm/llm-pi-ai` wraps `@earendil-works/pi-ai ^1.10.0` (its `package.json`). Forking dsh gains nothing over pi on the provider side.
- The native `packages/llm/llm-deepseek` adapter speaks Anthropic Messages: it posts to `${baseURL}/v1/messages` (`src/adapter.ts:130,156`), default base `https://api.deepseek.com/anthropic` (`config.ts:125`). NInfer also serves an Anthropic-compatible API; running `sdk-minimal` against it is untested.
- `pi-ai`'s OpenAI client requires an API key or `Authorization` header even for a keyless local server: set a placeholder.
- Qwen thinking switches known to `pi-ai`: `enable_thinking` and `chat_template_kwargs.enable_thinking`. Which one NInfer honours is unverified.
