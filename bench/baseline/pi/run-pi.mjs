/**
 * Runs the locally installed pi (bench/baseline/pi/node_modules) once, non-interactively,
 * against NInfer through the run's proxy (T0.5 / T3.2, README.md here).
 *
 * Usage: node bench/baseline/pi/run-pi.mjs <base_url> <message_file>
 *
 * pi reads its provider from <agent-dir>/models.json, whose baseUrl is literal, so a
 * fresh agent dir is written per run in %TEMP% (nothing from ~/.pi is read). Model
 * Qwen4-35B-A3B, placeholder key, thinking off, no session file, no network at start.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [baseUrl, messageFile] = process.argv.slice(2);
if (!baseUrl || !messageFile) {
  console.error('usage: node run-pi.mjs <base_url> <message_file>');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js');
const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-agent-'));
fs.writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify({
  providers: {
    ninfer: {
      name: 'NInfer',
      baseUrl,
      api: 'openai-completions',
      apiKey: 'placeholder',
      compat: { thinkingFormat: 'qwen-chat-template', supportsUsageInStreaming: true, maxTokensField: 'max_tokens' },
      models: [{ id: 'Qwen4-35B-A3B', name: 'Qwen4-35B-A3B', reasoning: true, contextWindow: 131072, maxTokens: 8192, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    },
  },
}, null, 2));
const message = fs.readFileSync(messageFile, 'utf8');
const r = spawnSync(process.execPath, [cli, '--print', '--provider', 'ninfer', '--model', 'Qwen4-35B-A3B', '--thinking', 'off', '--no-session', '--offline', '--', message], {
  env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  stdio: 'inherit',
  windowsHide: true,
});
fs.rmSync(agentDir, { recursive: true, force: true });
process.exit(r.status ?? 1);
