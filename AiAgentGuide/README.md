# AiAgentGuide

<!-- last-reviewed-commit: 5cbf6b8d (upstream deepseek-harness v0.3.0-rc.2, the commit TinyLoop started from) -->

The canonical guide for AI agents working in TinyLoop. It exists to save tokens: an agent reads the one file the routing table names instead of exploring a 26,000-file monorepo.

## About TinyLoop

TinyLoop starts from DeepSeek Harness (dsh): an all-plugin TypeScript agent harness on the vendored Cordis framework, 8,051 `.ts` files in 473 workspace packages. The goal is **not** to maintain dsh. It is to build a lean harness for a local model, with a startup overhead near 760 tokens, a byte-stable request prefix, capped tool output, and a plan executor that runs Claude's plans one step per fresh conversation.

**Status (2026-12-14):** the harness, executor and benchmark code are written and unit-tested (usage in `../TINYLOOP.md`); the live-server checks are pending. Progress is tracked in `Milestones.md`. The plan recommends writing a new minimal harness (about 2,500 lines) and using dsh as a reference and a source of two MIT modules, not forking the whole monorepo. The new code lives at the root of this repository (decided 2026-12-14); the tool is named **TinyLoop** (npm package/CLI `tinyloop`). The dsh tree here is reference only.

## Routing — what to read for each task

| If you are working on... | Read these first |
|---|---|
| **"Work on the next task"**, task status, what is done or blocked | `Milestones.md`: do the task under NEXT TASK following its plan in `TaskPlans/M<n>.md`, then update its status and the pointer as the file says |
| Using or changing the TinyLoop harness itself (`src/`, CLI, config) | `../TINYLOOP.md`, then `../PROMPT.md` (what the model sees) and the task's plan in `TaskPlans/` |
| Writing a plan for the executor | `../PLAN_FORMAT.md` |
| Direction, decisions, scope, roadmap, acceptance numbers | `LeanHarnessPlan.md` (also published as the Claude Doc "Lean local coding-agent harness plan") |
| Finding where a dsh subsystem lives (loop, system prompt, tools, compaction, providers, output caps, sub-agents, MCP, profiles) | `RepoMap.md`, then the one package README it names |
| The local model server: endpoint, model, context and cache limits, how to read its logs, measured speeds | `LocalSetup.md` |
| NInfer behaviour measured by the probe: usage fields, streaming, thinking switch, tool-call shape, cache and lanes | `NInferNotes.md` |
| Measuring tokens, prefix stability or cache hits | `LeanHarnessPlan.md` §2 and §7; the sidecar paths in `RepoMap.md` § Measurement sources |
| Changing upstream dsh code under `packages/`, `vendor/`, `apps/` | Root `AGENTS.md`, then `docs/architecture.md` and the package group's README (`packages/<group>/README.md`) |
| Running stock dsh against NInfer as a baseline | `LeanHarnessPlan.md` Appendix A; hints `DshNeedsNode24AndPnpm11.md`, `DshOpenAiRouteIsPiAi.md` |
| Anything touching tool output, compaction or the request prefix | `AgentHints/PrefixCacheBreakers.md`, `AgentHints/ToolOutputCapsLiveInThreePlaces.md` |
| A pitfall in this repository or its tooling | `AgentHints/_Index.md`: scan it, open only the matching hint files |
| A defect or inconsistency already found | `KnownIssues/_Index.md` |
| The post-task guide update (only when the developer says yes) | `RecurringTasks/_Index.md` |

## Folder layout

| Path | Holds |
|---|---|
| `README.md` | This routing file |
| `TaskPlans/` | Detailed plan per task (goal, files, steps, acceptance), one file per milestone, one `## <ID>` heading per task |
| `Milestones.md` | Execution tracker: milestones, tasks with IDs and statuses, NEXT TASK pointer, open decisions |
| `LeanHarnessPlan.md` | The engineering plan: decisions, measurements, keep/remove table, executor design, benchmark, roadmap |
| `RepoMap.md` | Where things are in dsh, and what to skip |
| `LocalSetup.md` | The NInfer server and the developer's machine |
| `NInferNotes.md` | What the T0.4 probe measured about NInfer, and what it means for the harness |
| `AgentHints/` | One short file per pitfall, indexed in `_Index.md` |
| `KnownIssues/` | Defects found, with file and line so they can be re-checked |
| `RecurringTasks/` | Developer-triggered maintenance procedures |
| `SessionNotes/` | Per-session lessons and live state (git-ignored) |

## Writing rules for this guide

- One home per fact. Link to it from elsewhere instead of copying.
- State facts as they stand, with file paths. Mark anything not verified as such.
- A new hint is one file in `AgentHints/` plus one row in its `_Index.md`, under 60 lines.
- Keep this README under 150 lines; it is read in every session.
