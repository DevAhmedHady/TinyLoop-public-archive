# On Windows a bare `bash` may be the WSL launcher

`spawn('bash')` on Windows can find `C:\Windows\System32\bash.exe`, which starts WSL (often with no distribution, or a Linux one without Node), not Git Bash. Its paths are `/mnt/c/...` and it cannot see Windows tools.

TinyLoop's shell tool finds Git Bash next to `where git` (`<git>\..\bin\bash.exe`), then under Program Files and `%LOCALAPPDATA%\Programs\Git`. `TINYLOOP_BASH` overrides this. See `findGitBash` in `packages/tinyloop/cli/src/tools/platform.ts`. Do not call a bare `bash` in new Windows code paths.

Related: decode child output with one `StringDecoder` per stream (`tools/proc.ts`). `chunk.toString('utf8')` turns a character split across two pipe chunks into two U+FFFD.
