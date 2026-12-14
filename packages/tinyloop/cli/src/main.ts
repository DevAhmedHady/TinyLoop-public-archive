#!/usr/bin/env node
/**
 * TinyLoop CLI (plan Appendix B): chat | dump-request | check | run | step | status.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { BuiltinBackend } from './backends/builtin.js';
import { ExternalBackend } from './backends/external.js';
import type { Backend } from './backends/types.js';
import { chat } from './cli/chat.js';
import { ConfigError, connectionFor, DEFAULT_CONFIG, loadConfig, type Config } from './config.js';
import { formatIssues, loadPlan } from './executor/plan.js';
import { EXIT_INFRA, runPlan } from './executor/runner.js';
import { prefixFor } from './prefix.js';
import { Conversation } from './provider/chat.js';

const HELP = `tinyloop — lean local coding-agent harness

Usage:
  tinyloop chat [--workdir <dir>]
  tinyloop dump-request [--message <text>]
  tinyloop check <plan.yaml>
  tinyloop run <plan.yaml> [--from <step>] [--backend builtin|pi|dsh]
  tinyloop step <plan.yaml> <step> [--backend builtin|pi|dsh]
  tinyloop status [<run-dir>|latest] [--repo <dir>]
  tinyloop --version

Options:
  --config <file>   default: tinyloop.config.yaml in the working directory
  --workdir <dir>   default: current directory
  --unsafe          disable the shell deny-list
  --agents-md       add AGENTS.md/CLAUDE.md (first 2,000 characters) to the first message

Exit codes: 0 all steps ok, 2 stopped on a failed step, 3 infrastructure error.`;

function version(): string {
  const pkgFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as { version: string };
  return `tinyloop ${pkg.version} prefix ${prefixFor(DEFAULT_CONFIG.shell).sha256}`;
}

function backendFor(name: string, config: Config): Backend {
  if (name === 'builtin') return new BuiltinBackend(config, {}, undefined, connectionFor(config));
  if (name === 'pi') return new ExternalBackend('pi', config.piCommand, config.baseUrl);
  if (name === 'dsh') return new ExternalBackend('dsh', config.dshCommand, config.baseUrl);
  throw new ConfigError(`unknown back end "${name}"; use builtin, pi or dsh`);
}

function latestRun(repo: string): string | null {
  const runs = path.join(repo, '.tinyloop', 'runs');
  if (!fs.existsSync(runs)) return null;
  const all = fs.readdirSync(runs).sort();
  return all.length > 0 ? path.join(runs, all[all.length - 1]!) : null;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      workdir: { type: 'string' },
      message: { type: 'string' },
      from: { type: 'string' },
      backend: { type: 'string', default: 'builtin' },
      repo: { type: 'string' },
      unsafe: { type: 'boolean', default: false },
      'agents-md': { type: 'boolean', default: false },
      version: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.version) {
    console.log(version());
    return 0;
  }
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd) {
    console.log(HELP);
    return cmd ? 0 : 1;
  }
  if (values.unsafe) process.env['TINYLOOP_UNSAFE'] = '1';
  const workdir = path.resolve(values.workdir ?? process.cwd());
  const config = loadConfig(values.config, workdir);
  if (values['agents-md']) config.agentsMd = true;

  switch (cmd) {
    case 'chat':
      return chat(config, workdir);
    case 'dump-request': {
      const prefix = prefixFor(config.shell);
      const conv = new Conversation(config, prefix);
      conv.addUser(values.message ?? 'Reply with OK');
      const body = conv.body();
      process.stdout.write(body);
      process.stderr.write(`\nprefix ${prefix.sha256}\nbody ${Buffer.byteLength(body)} bytes\n`);
      return 0;
    }
    case 'check': {
      if (!rest[0]) throw new ConfigError('usage: tinyloop check <plan.yaml>');
      const { plan, issues } = loadPlan(rest[0]);
      if (issues.length > 0) console.log(formatIssues(issues));
      if (plan) console.log(`ok: plan "${plan.plan}", ${plan.steps.length} steps, repo ${plan.repo}`);
      return plan ? 0 : 1;
    }
    case 'run':
    case 'step': {
      if (!rest[0] || (cmd === 'step' && !rest[1])) throw new ConfigError(`usage: tinyloop ${cmd} <plan.yaml>${cmd === 'step' ? ' <step>' : ''}`);
      const { plan, issues } = loadPlan(rest[0]);
      if (issues.length > 0) console.error(formatIssues(issues));
      if (!plan) return EXIT_INFRA;
      const controller = new AbortController();
      let interrupts = 0;
      const onSigint = (): void => {
        interrupts++;
        if (interrupts > 1) process.exit(130);
        console.error('interrupt: stopping after resetting the current step (Ctrl+C again to quit now)');
        controller.abort();
      };
      process.on('SIGINT', onSigint);
      process.on('SIGTERM', () => process.exit(143));
      const opts = { plan, config, backend: backendFor(values.backend ?? 'builtin', config), signal: controller.signal };
      const summary = await runPlan(cmd === 'step' ? { ...opts, only: rest[1]! } : values.from ? { ...opts, from: values.from } : opts);
      process.removeListener('SIGINT', onSigint);
      if (fs.existsSync(path.join(summary.runDir, 'STATUS.md'))) console.log(`status: ${path.join(summary.runDir, 'STATUS.md')}`);
      return summary.exitCode;
    }
    case 'status': {
      const repo = path.resolve(values.repo ?? workdir);
      const target = !rest[0] || rest[0] === 'latest' ? latestRun(repo) : path.resolve(rest[0]);
      if (!target || !fs.existsSync(path.join(target, 'STATUS.md'))) {
        console.error('no run found');
        return 1;
      }
      process.stdout.write(fs.readFileSync(path.join(target, 'STATUS.md'), 'utf8'));
      return 0;
    }
    default:
      console.error(`unknown command "${cmd}"\n\n${HELP}`);
      return 1;
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof ConfigError ? err.message : err instanceof Error ? (err.stack ?? err.message) : String(err));
      process.exit(err instanceof ConfigError ? 1 : EXIT_INFRA);
    },
  );
}
