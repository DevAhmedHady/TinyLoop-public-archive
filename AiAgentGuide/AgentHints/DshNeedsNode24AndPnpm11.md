# Stock dsh needs Node 24+ and pnpm 11

Root `package.json`: `"engines": {"node": "^24.22.3 || >=26.13.1"}`, `"packageManager": "pnpm@11.28.5"`. `pnpm install` on Node 22 fails.

- The minimal composition still pulls `node-pty`, `koffi` and `sharp`, and the native addon in `native/system` publishes packages only for darwin and linux. dsh's own `docs/development.md` suggests WSL 2 when native builds get in the way on Windows.
- The lean harness in the plan targets Node 22 LTS with no native modules, so this applies only to running stock dsh as a baseline.
