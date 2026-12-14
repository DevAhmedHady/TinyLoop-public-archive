# PROMPT.md — the system prompt under development

This file is the frozen-prefix template. The harness renders it into
`src/prefix.ts` (generated; do not edit by hand) and verifies at build time
that the rendered prefix is byte-stable and within its length budget.

Rules:
- The prefix is frozen per run: it is rendered once and reused across every
  turn of a run so the NInfer server's prefix cache stays warm (plan §3.1).
- Edit this file to change the prompt; run `npm run build` to re-render and
  re-check the prefix hash and length.
- The CLI renders it: `tinyloop dump-request --prompt-file PROMPT.md`
- Keep it under the token budget (~760 tokens per the plan §3.1 target).

The agent operates on plan files: it reads `PLAN_FORMAT.md`, then
`run <plan file>`, then `status <run directory>`.
- Branch convention: one branch per plan, named `tinyloop/<plan>`.
- Run artifacts live in `.tinyloop/runs/<run-id>/`.
