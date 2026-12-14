/** Regenerate PROMPT.md from src/prefix.ts: `npm run prompt-md`. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREFIX, prefixVariants, SYSTEM_PROMPT, TOOLS_JSON } from '../prefix.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = path.join(root, 'PROMPT.md');
const measured = (() => {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const m = /<!-- measured -->\n([\s\S]*?)\n<!-- \/measured -->/.exec(old);
  return m?.[1] ?? 'Not measured yet. T1.8 records `usage.prompt_tokens` for "Reply with OK" here.';
})();
const VARIANTS = prefixVariants();
const tools = (JSON.parse(TOOLS_JSON) as unknown[]).map((t) => JSON.stringify(t));
const text = `# PROMPT.md — exactly what the model sees

Generated from \`src/prefix.ts\` by \`npm run prompt-md\`; do not edit by hand. A unit test fails when this file and the code disagree. Changing a byte of the prefix is a release event (plan §3.1): the hash below changes and the server's prefix cache starts cold.

Prefix SHA-256 (tools JSON + newline + system message JSON, the same formula as \`bench/proxy/analyze.mjs\`):

\`${PREFIX.sha256}\`

Size: system message ${PREFIX.systemMessageJson.length} characters, tools ${PREFIX.toolsJson.length} characters.

## Measured tokens

<!-- measured -->
${measured}
<!-- /measured -->

## System prompt

\`\`\`text
${SYSTEM_PROMPT}
\`\`\`

## Tools (in this order)

${tools.map((t) => '```json\n' + t + '\n```').join('\n\n')}

## Other operating systems and shells

The prompt above is the one for Windows with Windows PowerShell (\`shell: powershell\`, the Windows default). With another OS or \`shell\` setting, exactly two strings change: in the first line of the system prompt, "on Windows" names the OS and "runs PowerShell" names the shell; in the shell tool, "Run a PowerShell command" names the shell. Everything else is the same bytes. Each pair has its own fixed prefix:

| OS | shell setting | shell named in the prompt | Prefix SHA-256 |
|---|---|---|---|
${VARIANTS.map((v) => `| ${v.os} | ${v.shell} | ${v.label} | \`${v.sha256}\` |`).join('\n')}
`;
fs.writeFileSync(file, text);
console.log(`wrote ${file} (prefix ${PREFIX.sha256.slice(0, 12)})`);
