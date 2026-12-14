# Commit with everything staged (lefthook can drop unstaged changes)

The pre-commit job `lint (staged)` in `lefthook.yml` has `stage_fixed: true`. Before it runs, lefthook saves every unstaged change to `.git/info/lefthook-unstaged.patch` and resets those files. If the hook fails and the patch no longer applies (for example after `git mv` renames), lefthook reports "Unable to restore previously hidden unstaged changes" and the patch is gone.

On 2026-12-14 this wiped 49 modified files; they were rebuilt from another checkout and the session transcripts.

- Stage everything for the commit first (`git add -A`), so nothing is unstaged.
- If you must commit only part of the tree, back up first: `git diff --binary HEAD > dist/before-commit.patch` plus a tar of untracked files.
- Run the hook's checks by hand before committing (see `lefthook.yml`): `scripts/run-oxlint.ts --config .oxlintrc.staged.json` on the staged files, `git diff --cached --check`.
- `.oxlintrc.staged.json` replaces the main ignore list; add a new ignore to both files.
