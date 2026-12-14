# Upstream CLAUDE.md files are git symlinks

Upstream, `CLAUDE.md`, `packages/CLAUDE.md` and `vendor/CLAUDE.md` are git symlinks (mode 120000) to `AGENTS.md`, and `.claude/skills` links to `.agents/skills`. This Windows clone has `core.symlinks=false`, so each is a 9-byte text file holding the target path. Agents reading them get nothing.

- The root `CLAUDE.md` was replaced on 2026-12-14 with TinyLoop's own instructions; git shows it as a type change from the upstream symlink. That is intended.
- `packages/CLAUDE.md` and `vendor/CLAUDE.md` still hold only `AGENTS.md`. Read the root `AGENTS.md` yourself when changing code there.
- `.claude/skills` loads no upstream skills on this clone, which also keeps 23 skill descriptions out of every session.
