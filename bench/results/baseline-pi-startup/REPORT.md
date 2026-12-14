# Suite report: baseline-pi-startup

2 runs. Generated 2026-12-14T13:00:30.326Z.

## Per harness

| Harness | Runs | Solved | Prompt tokens / solved | Uncached / solved | Output / solved | Calls / task | Wall s / task | Prefill s / task (TTFB) | Startup tokens | Runs with >1 prefix |
|---|---|---|---|---|---|---|---|---|---|---|
| tinyloop | 1 | 100% | 1,960 | 258 | 28 | 2.0 | 1.4 | 0.5 | 950 | 0 |
| pi | 1 | 100% | 1,584 | 1,584 | 2 | 1.0 | 2.2 | 0.9 | 1,584 | 0 |

## Acceptance against pi (plan §7.3)

- PASS: Solved rate not lower than pi (100% vs 100%)
- FAIL: Prompt tokens per solved task at most 110% of pi (1,960 vs 1,584)
- PASS: Wall time not higher than pi (1.4 s vs 2.2 s)

## Per task

| Task | Harness | Solved | Results | Prompt (avg) | Cached (avg) | Calls (avg) | Wall s (avg) |
|---|---|---|---|---|---|---|---|
| ok | tinyloop | 1/1 | ok | 1,960 | 1,702 | 2.0 | 1.4 |
| ok | pi | 1/1 | ok | 1,584 | 0 | 1.0 | 2.2 |

Raw data: `runs.jsonl` (one record per run, with the temp folder holding its proxy log and transcripts).
