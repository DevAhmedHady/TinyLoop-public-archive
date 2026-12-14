# Remote shells time out on whole-repo commands

On 2026-12-14 a remote shell reading this clone on Windows timed out after 120 s on `git status` (26,000 tracked files). `ls` of one folder and reading single files were fast.

- Do not run `git status`, `find .`, `du` or a recursive grep over the whole repository through a connected-folder shell. Scope every command to one package folder.
- For broad read-only analysis, a fresh shallow clone of upstream (`git clone --depth 1 https://github.com/deepseek-ai/deepseek-harness`) in a Linux workspace is much faster; TinyLoop started from commit `5cbf6b8d`.
