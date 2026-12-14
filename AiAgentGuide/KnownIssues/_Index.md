# KnownIssues index

Defects, inconsistencies and gaps found while working in TinyLoop or upstream dsh. One row per issue, with file and line so it can be re-checked.

| Date | Area | Issue | Location | Status |
|---|---|---|---|---|
| 2026-12-14 | Server | Host tier full of restored sessions at start → most turns miss the cache (`no Host room`); blocks T1.8 cache check, T3.4, T3.3, T4.5 numbers | `logs\ninfer-qwen4-task.log`, start 12:43; `NInferNotes.md` | open (developer) |
| 2026-12-14 | Bench | `bench/lib/common.mjs` untracked by root `.gitignore` `lib/` | `.gitignore` | fixed: `!/bench/lib/` |
