# Node tests that pass on Linux and fail on Windows

Found running `npm test` (now `pnpm tl:test`; files under `packages/tinyloop/cli/`) on the developer's machine, 2026-12-14 (both were test bugs, not harness bugs):

- `import()` of an absolute path: `import('C:/...')` throws `ERR_UNSUPPORTED_ESM_URL_SCHEME`. Pass `pathToFileURL(p).href` (`src/prefix.test.ts`).
- `%TEMP%` is an 8.3 short path here (`C:\Users\AHMEDH~1\...`). `fs.realpathSync` keeps the short form; `fs.realpathSync.native` expands it. Compare paths with the same function the code uses (`resolveInWorkdir` uses `.native`, `src/tools/paths.ts`).
- Fixture paths printed by bench scripts also show the `AHMEDH~1` form; both forms name the same folder.
