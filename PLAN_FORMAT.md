# PLAN_FORMAT.md — how to write a plan file for TinyLoop

A plan file is a YAML document describing one unit of work. The agent reads it,
executes the steps, and writes per-step results back into the same file.

```yaml
name: short-identifier          # used for the branch name: tinyloop/<name>
goal: one-sentence description of the intended end state
steps:
  - id: s1
    description: what this step does
    verify: how to check it succeeded (command or observable result)
```

Notes:
- `tinyloop` is the tool under test: its CLI runs the agent against a plan file.
- One branch per plan, named `tinyloop/<name>`.
- Keep `goal` to one sentence; details belong in step descriptions.
- Every step needs a `verify` line; the executor uses it to gate advancement.
