/**
 * Run configuration (TaskPlans/M1.md T1.1). Loaded from `tinyloop.config.yaml`
 * in the working directory, or from `--config <file>`. Unknown keys are errors
 * so a typo never silently changes the request bytes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

export type Thinking = 'off' | 'on';

export interface Config {
  baseUrl: string;
  model: string;
  temperature: number;
  top_p: number;
  max_tokens: number;
  thinking: Thinking;
  /** Which request field carries the thinking switch (NInferNotes.md). */
  thinkingField: 'chat_template_kwargs' | 'enable_thinking' | 'none';
  /** Send `stream_options: {include_usage: true}`. */
  streamUsage: boolean;
  shell: 'powershell' | 'pwsh' | 'bash';
  rgPath: string;
  requestTimeoutS: number;
  denyExtra: string[];
  /** External back ends (plan §6.6). `{message_file}` and `{workdir}` are substituted. */
  piCommand: string[];
  dshCommand: string[];
  /** Opt-in (T5.1): add the workdir's AGENTS.md or CLAUDE.md, capped, to the first user message. */
  agentsMd: boolean;
}

export const DEFAULT_CONFIG: Config = {
  baseUrl: 'http://127.0.0.1:8080/v1',
  model: 'Qwen4-35B-A3B',
  temperature: 0.6,
  top_p: 0.95,
  max_tokens: 8192,
  thinking: 'off',
  thinkingField: 'chat_template_kwargs',
  streamUsage: true,
  shell: process.platform === 'win32' ? 'powershell' : 'bash',
  rgPath: 'rg',
  requestTimeoutS: 600,
  denyExtra: [],
  // Unverified until T0.5 records pi's real non-interactive flags.
  piCommand: ['pi', '--print', '@{message_file}'],
  agentsMd: false,
  dshCommand: ['dsh', '--profile', 'sdk-minimal', '--patch', 'lean.patch.yml', '--prompt-file', '{message_file}'],
};

export class ConfigError extends Error {}

export function loadConfig(file?: string, cwd = process.cwd()): Config {
  const target = file ?? path.join(cwd, 'tinyloop.config.yaml');
  if (!fs.existsSync(target)) {
    if (file) throw new ConfigError(`config file not found: ${file}`);
    return { ...DEFAULT_CONFIG };
  }
  const raw: unknown = parse(fs.readFileSync(target, 'utf8')) ?? {};
  return mergeConfig(raw, target);
}

export function mergeConfig(raw: unknown, source = 'config'): Config {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ConfigError(`${source}: expected a mapping`);
  }
  const out: Config = { ...DEFAULT_CONFIG };
  const o = out as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(raw)) {
    if (!(key in DEFAULT_CONFIG)) throw new ConfigError(`${source}: unknown key "${key}"`);
    const def = (DEFAULT_CONFIG as unknown as Record<string, unknown>)[key];
    if (Array.isArray(def)) {
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
        throw new ConfigError(`${source}: "${key}" must be a list of strings`);
      }
    } else if (typeof value !== typeof def) {
      throw new ConfigError(`${source}: "${key}" must be a ${typeof def}`);
    }
    o[key] = value;
  }
  const enums: Record<string, readonly string[]> = {
    thinking: ['off', 'on'],
    thinkingField: ['chat_template_kwargs', 'enable_thinking', 'none'],
    shell: ['powershell', 'pwsh', 'bash'],
  };
  for (const [key, allowed] of Object.entries(enums)) {
    if (!allowed.includes(o[key] as string)) {
      throw new ConfigError(`${source}: "${key}" must be one of ${allowed.join(', ')}`);
    }
  }
  return out;
}
