# The root `.gitignore` rule `lib/` hides every folder named `lib`

The upstream rule `lib/` (build output) matches at any depth, so a source folder such as `bench/lib/` is silently untracked and does not travel with the repository. On 2026-12-14 `bench/lib/common.mjs`, imported by every acceptance and suite script, was missing on the Windows machine for this reason and had to be rewritten.

- `.gitignore` now re-includes it with `!/bench/lib/`. Add a similar line for any new source folder named `lib`, or pick another name.
- Check with `git check-ignore -v <file>` (exit 1 means not ignored).
