# RecurringTasks index

Developer-triggered procedures only. Never run one unprompted; a session may **offer** the post-task guide update when its work is ready, and run it on a yes.

## Post-task guide update

Trigger phrases: "update the guide", "post-task guide update", "حدّث الدليل".

1. Re-read this session's `SessionNotes/<date>_<slug>.md`, including the lessons from before any compaction.
2. For each lesson, decide its home: a fact about where code lives → `RepoMap.md`; a pitfall → a new or existing file in `AgentHints/` plus its `_Index.md` row; a defect → a row in `KnownIssues/_Index.md`; a decision or a changed plan → `LeanHarnessPlan.md`; the server or machine → `LocalSetup.md`; a new task type → a routing row in `README.md`.
3. Fix guide content the session proved wrong or stale. One home per fact: update it there and link to it elsewhere.
4. Update the `last-reviewed-commit` marker in `README.md` if the guide was checked against newer code.
5. Show the developer the list of guide files changed, with one line each. Commit only if asked.
