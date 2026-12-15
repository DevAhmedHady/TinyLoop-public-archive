# AgentHints index

Pitfall warnings specific to this repository and its tooling. Scan the table, open only the files that match your work. Not rules, not a checklist.

| Theme | Hint | One line |
|---|---|---|
| Repo layout | `ClaudeMdSymlinksAreTextOnWindows.md` | Upstream `CLAUDE.md` files are git symlinks; on this Windows clone they are 9-byte text files |
| Token cost | `SnapshotsAreTheTokenGroundTruth.md` | Measure prompt and schema size from `snapshots/**` sidecars, not by running dsh |
| Token cost | `ToolOutputCapsLiveInThreePlaces.md` | Output size is set by the spill policy, each tool's own limit, and the pruner |
| Cache | `PrefixCacheBreakers.md` | What in dsh rewrites the request prefix or opens a second lane |
| Providers | `DshOpenAiRouteIsPiAi.md` | dsh's OpenAI-compatible provider is pi's library; the native one speaks Anthropic Messages |
| Build | `DshNeedsNode24AndPnpm11.md` | Stock dsh will not install on Node 22; Windows native modules are a further risk |
| Tooling | `ConnectedFolderShellIsSlowOnThisRepo.md` | Remote shells time out on `git status` or `find` over 26,000 files |
| Server | `NInferHostCacheNeedsFreeRam.md` | The prefix cache silently turns off when Windows refuses the pinned RAM |
| Server | `NInferHostTierFullAfterRestore.md` | A pinned cache can be full of restored sessions; then turns miss with `no Host room` |
| Tests | `WindowsTestPitfalls.md` | `import()` needs a file URL; `%TEMP%` is an 8.3 path that only `realpathSync.native` expands; case-only name clashes; client specs must be `*.client.spec.ts` |
| Repo layout | `RootGitignoreHidesLibFolders.md` | Root `lib/` ignore rule untracks any source folder named `lib` (bench/lib) |
| Shell | `WindowsBashMayBeWsl.md` | A bare `bash` on Windows can start WSL; TinyLoop looks for Git Bash next to git |
| Desktop app | `DesktopDevAppPitfalls.md` | `build:artifacts` breaks a running dev app; a second instance needs its own runtime folder and ports; packaging fails EPERM while the app runs from `win-unpacked`; MSVC 14.51 vs app-cast; CDP driving traps |
| Git | `CommitWithEverythingStaged.md` | A partial commit can lose unstaged changes: lefthook hides them and may not restore them |
