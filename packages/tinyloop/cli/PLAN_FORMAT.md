# PLAN_FORMAT.md — how Claude writes a TinyLoop plan

TinyLoop runs a plan one step at a time. Every step is a **fresh conversation** with a small local model (Qwen4-35B-A3B on one RTX 3090) that remembers nothing from earlier steps. The executor, not the model, runs your verify commands, checks which files changed, commits a passing step and resets a failing one. Write each step so that a capable but literal junior developer, who has never seen the repository, can finish it in a few minutes.

Check a plan before running it: `tinyloop check plan.yaml`.

## Schema

```yaml
plan: add-audit-log            # lowercase letters, digits, dashes; names the branch tinyloop/<plan>
repo: .                        # target git repository, relative to this file
defaults:                      # all optional; values shown are the defaults
  max_turns: 25                # model requests per step
  token_budget: 24000          # conversation size (prompt + output) per step
  repair_attempts: 2           # extra tries after a failed verify or scope check
  on_fail: stop                # stop | skip (skip continues with steps that do not depend on it)
  wall_clock_s: 900            # per step
  verify_timeout_s: 300        # per verify command
steps:
  - id: s01                    # unique; letters, digits, dashes
    title: Add AuditEntry entity
    instructions: |            # exact paths, symbols and the change wanted
      Create src/Domain/AuditEntry.cs with properties Id (Guid), At (DateTimeOffset),
      Actor (string), Action (string). Follow the style of src/Domain/Patient.cs.
    read_first: [src/Domain/Patient.cs]   # optional; the model is told to read these
    allowed_paths: ["src/Domain/**"]      # required; globs (*, **, ?, {a,b}); every changed file must match
    verify:                               # required; PowerShell commands run in the repo root, all must exit 0
      - dotnet build src/Domain --nologo -v q
  - id: s02
    title: Register DbSet
    depends_on: [s01]                     # optional; only earlier steps; skipped if a dependency failed
    instructions: Add `public DbSet<AuditEntry> AuditEntries => Set<AuditEntry>();` to AppDbContext in src/Infrastructure/AppDbContext.cs.
    allowed_paths: ["src/Infrastructure/AppDbContext.cs"]
    verify:
      - dotnet build --nologo -v q
    max_turns: 15                         # per-step overrides: max_turns, token_budget, wall_clock_s
```

## Rules for good steps

1. **Small.** One step changes a few files. If you need "and then", make two steps.
2. **Exact.** Name files, classes, methods, signatures and expected values. Quote the code to add when it is short. Never write "investigate", "explore", "figure out" or "as needed": `tinyloop check` warns about them.
3. **Self-contained.** The model does not see earlier steps. Anything it needs (a name created in s03, a convention) must be written in this step. The executor adds the model's final summary of each `depends_on` step (600 characters at most), but do not rely on it for facts.
4. **Verifiable in under two minutes.** Prefer the narrowest build or test command (`dotnet test tests/X --filter Name`, `npx ng test --include src/app/x`). The step passes only when every command exits 0.
5. **Tight `allowed_paths`.** Changes outside them fail the step (`scope_violation`). Include test files the step must create.
6. **Mind the budget.** A step that needs to read many large files will hit `token_budget` (`budget_exceeded`): split it, or point `read_first` at the one file that matters.

## What comes back

Each run writes `.tinyloop/runs/<run-id>/` in the target repository:

- `STATUS.md`: one line per step and a **Needs attention** section with the failing command, its last 60 lines of output, the files outside `allowed_paths`, the model's last message, and the path of the discarded diff. Read this to re-plan.
- `status.jsonl`: the same data, one JSON record per step attempt.
- `step-<id>.jsonl`: full transcript; `step-<id>.failed.patch`: the discarded changes of a failed step; `out/`: full outputs that were truncated in the conversation.

Results: `ok`, `verify_failed`, `scope_violation`, `budget_exceeded`, `max_turns`, `timeout`, `model_error`, `stuck` (the model repeated itself or made no progress for 8 turns), `skipped_dependency`, `interrupted`, `needs_claude` (the step failed in two runs: fix the step before retrying), `infra_error`.

Successful steps are commits `tinyloop(<plan>): <id> <title>` on branch `tinyloop/<plan>` in the worktree `.tinyloop/worktrees/<plan>`. Nothing is pushed. Re-running the plan skips steps already `ok`; `--from <id>` starts later; `tinyloop step plan.yaml <id>` runs one step.
