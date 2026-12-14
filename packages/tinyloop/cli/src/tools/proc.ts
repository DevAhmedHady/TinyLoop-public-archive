/**
 * Child processes with timeouts and process-tree kill
 * (TaskPlans/M1.md T1.4, M4.md T4.3). Shared by the shell tool and verify.
 */
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { shellExecutable, type ShellKind } from './platform.js';

export interface ProcResult {
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
  ms: number;
}

export interface ProcOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  /** Keep at most this many characters of output in memory (the tail). */
  maxBufferChars?: number;
  stdin?: string;
  /** Each decoded piece of stdout/stderr as it arrives (display only). */
  onOutput?: (text: string) => void;
}

const live = new Set<number>();

export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }
}

let hooked = false;
function hookExit(): void {
  if (hooked) return;
  hooked = true;
  const cleanup = (): void => {
    for (const pid of live) killTree(pid);
    live.clear();
  };
  // The CLI turns SIGINT/SIGTERM into process.exit(), which runs this.
  process.on('exit', cleanup);
}

export function runProcess(command: string, args: string[], opts: ProcOptions): Promise<ProcResult> {
  hookExit();
  const started = Date.now();
  const maxChars = opts.maxBufferChars ?? 4_000_000;
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    if (child.pid !== undefined) live.add(child.pid);
    let output = '';
    let timedOut = false;
    let aborted = false;
    const add = (text: string): void => {
      if (text !== '') opts.onOutput?.(text);
      output += text;
      if (output.length > maxChars * 1.5) output = output.slice(output.length - maxChars);
    };
    // One decoder per stream: a UTF-8 character split across two chunks must
    // not become two replacement characters.
    const outDec = new StringDecoder('utf8');
    const errDec = new StringDecoder('utf8');
    child.stdout?.on('data', (chunk: Buffer) => add(outDec.write(chunk)));
    child.stderr?.on('data', (chunk: Buffer) => add(errDec.write(chunk)));
    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
    const kill = (): void => {
      if (child.pid !== undefined) killTree(child.pid);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    const onAbort = (): void => {
      aborted = true;
      kill();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (exitCode: number | null, extra = ''): void => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (child.pid !== undefined) live.delete(child.pid);
      add(outDec.end() + errDec.end());
      if (output.length > maxChars) output = output.slice(output.length - maxChars);
      resolve({ output: output + extra, exitCode, timedOut, aborted, ms: Date.now() - started });
    };
    child.on('error', (err) => finish(null, `${output ? '\n' : ''}failed to start ${command}: ${err.message}`));
    child.on('close', (code) => finish(code));
  });
}

/** PowerShell `-EncodedCommand` avoids every quoting problem. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export const PS_PREAMBLE =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; $env:DOTNET_CLI_UI_LANGUAGE='en'; ";

/** XML escapes CLIXML uses, plus its `_xHHHH_` character escapes. */
function unescapeClixml(text: string): string {
  return text
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

const STREAM_PREFIX: Record<string, string> = { error: '', warning: 'WARNING: ', verbose: 'VERBOSE: ', debug: 'DEBUG: ' };

/**
 * Turn the CLIXML Windows PowerShell writes to a redirected stderr back into
 * plain lines. With -EncodedCommand it serializes errors, warnings, verbose,
 * progress and Write-Host records there (`#< CLIXML <Objs ...>`) whatever
 * -OutputFormat says. Errors and warnings become text lines; progress and
 * information records are dropped (Write-Host text already reached stdout).
 * @param output - the combined output of the process.
 * @returns the output without CLIXML.
 */
export function decodeClixml(output: string): string {
  if (!output.includes('#< CLIXML')) return output;
  return output
    .replace(/^#< CLIXML\r?\n?/gm, '')
    .replace(/<Objs\b[^>]*>([\s\S]*?)<\/Objs>/g, (_m, body: string) => {
      const lines: string[] = [];
      for (const m of body.matchAll(/<S S="(\w+)">([\s\S]*?)<\/S>/g)) {
        const prefix = STREAM_PREFIX[m[1]!.toLowerCase()];
        if (prefix !== undefined) lines.push(prefix + unescapeClixml(m[2]!).replace(/\r?\n$/, ''));
      }
      return lines.join('\n');
    })
    .replace(/\n{3,}/g, '\n\n');
}

/** Command line for one shell invocation of `script` with the configured shell. */
export function shellCommand(shell: ShellKind, script: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  // Arguments go to the program directly (no intermediate shell), so the
  // script needs no quoting for bash or sh either.
  const exe = shellExecutable(shell, platform);
  if (shell === 'bash' || shell === 'sh') return { command: exe, args: ['-c', script] };
  return {
    command: exe,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(PS_PREAMBLE + script)],
  };
}
