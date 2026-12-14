/**
 * Child processes with timeouts and process-tree kill
 * (TaskPlans/M1.md T1.4, M4.md T4.3). Shared by the shell tool and verify.
 */
import { spawn, spawnSync } from 'node:child_process';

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
    const append = (chunk: Buffer): void => {
      output += chunk.toString('utf8');
      if (output.length > maxChars * 1.5) output = output.slice(output.length - maxChars);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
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

/** Command line for one shell invocation of `script` with the configured shell. */
export function shellCommand(shell: 'powershell' | 'pwsh' | 'bash', script: string): { command: string; args: string[] } {
  if (shell === 'bash') return { command: 'bash', args: ['-c', script] };
  const exe = shell === 'pwsh' ? 'pwsh' : 'powershell.exe';
  return {
    command: exe,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(PS_PREAMBLE + script)],
  };
}
