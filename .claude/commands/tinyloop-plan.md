---
description: Write a TinyLoop plan for a coding task, run it on the local model, and re-plan failed steps (T5.6)
argument-hint: <target repo path> <what to build>
---

Goal: $ARGUMENTS

1. Read `packages/tinyloop/cli/PLAN_FORMAT.md` in the TinyLoop repository. Read only the files of the target repository that the plan needs: enough to name exact paths, symbols and verify commands.
2. Write the plan to `<target repo>/.tinyloop/plans/<plan>.yaml` with `repo: ../..` (TinyLoop keeps `.tinyloop/` out of git). Small steps, exact instructions, tight `allowed_paths`, fast verify commands.
3. Run `tinyloop check <plan file>` and fix every error and warning.
4. Ask me before running. Then run `tinyloop run <plan file>` from the target repository. It can take a while; do not interrupt it.
5. Read `<target repo>/.tinyloop/runs/<latest>/STATUS.md`. For each step under "Needs attention": read its failing output and discarded patch, rewrite that step (split it, add the missing fact, fix the verify command, widen `allowed_paths` only if the plan was wrong), and run again. A step marked `needs_claude` must be changed before it will run again.
6. When every step is `ok`, summarise the commits on branch `tinyloop/<plan>` in the worktree `.tinyloop/worktrees/<plan>` and ask me whether to merge. Never push.
