/**
 * Frozen prefix (plan §3.1, TaskPlans/M1.md T1.1).
 *
 * The system message and the six tool definitions are literal JSON text, so
 * the bytes sent to the server are under direct control. Nothing variable is
 * interpolated: no date, cwd, OS version, model name, user or git state.
 * Changing any byte here is a release event: the hash changes and PROMPT.md
 * must be updated (a unit test enforces this).
 */
import crypto from 'node:crypto';

export const SYSTEM_PROMPT = [
  'You are a coding agent working in a git repository on Windows. The shell tool runs PowerShell.',
  'Rules:',
  '- Do exactly the task you are given. Do not make unrelated changes.',
  '- Read a file before you edit it. Use edit for existing files and write only for new files.',
  '- Paths are relative to the working directory.',
  '- Keep shell output small: filter it, and avoid commands that print whole files or huge listings.',
  '- Tool output may be truncated. The note at the end says how to get the rest.',
  '- Run the verification commands named in the task before you finish.',
  '- If you are blocked, stop and say why in one or two sentences.',
  '- When done, reply with a short summary of what you changed and no tool call.',
].join('\n');

export const TOOL_NAMES = ['read', 'write', 'edit', 'grep', 'glob', 'shell'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Literal tools JSON, fixed order. Edit with care: these bytes are the cache key. */
export const TOOLS_JSON =
  '[' +
  [
    '{"type":"function","function":{"name":"read","description":"Read a text file. Returns numbered lines. Use offset and limit for large files.","parameters":{"type":"object","properties":{"path":{"type":"string"},"offset":{"type":"integer","description":"First line, 1-based"},"limit":{"type":"integer","description":"Max lines (default 400)"}},"required":["path"]}}}',
    '{"type":"function","function":{"name":"write","description":"Create a new file or replace a whole file.","parameters":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}},"required":["path","content"]}}}',
    '{"type":"function","function":{"name":"edit","description":"Replace exact text in a file. old_string must match exactly once unless replace_all is true.","parameters":{"type":"object","properties":{"path":{"type":"string"},"old_string":{"type":"string"},"new_string":{"type":"string"},"replace_all":{"type":"boolean"}},"required":["path","old_string","new_string"]}}}',
    '{"type":"function","function":{"name":"grep","description":"Search file contents with a regular expression (ripgrep). Returns path:line:text.","parameters":{"type":"object","properties":{"pattern":{"type":"string"},"path":{"type":"string","description":"File or folder (default .)"},"glob":{"type":"string","description":"Filter files, e.g. *.cs"}},"required":["pattern"]}}}',
    '{"type":"function","function":{"name":"glob","description":"List files matching a glob pattern, e.g. src/**/*.ts.","parameters":{"type":"object","properties":{"pattern":{"type":"string"}},"required":["pattern"]}}}',
    '{"type":"function","function":{"name":"shell","description":"Run a PowerShell command in the working directory. Returns output and exit code.","parameters":{"type":"object","properties":{"command":{"type":"string"},"timeout_s":{"type":"integer","description":"Default 120, max 600"}},"required":["command"]}}}',
  ].join(',') +
  ']';

export const SYSTEM_MESSAGE_JSON = JSON.stringify({ role: 'system', content: SYSTEM_PROMPT });

/** Same formula as bench/proxy/analyze.mjs `prefixSha256`. */
export function prefixHash(toolsJson: string, systemMessageJson: string): string {
  return crypto.createHash('sha256').update(`${toolsJson}\n${systemMessageJson}`).digest('hex');
}

export interface Prefix {
  readonly systemMessageJson: string;
  readonly toolsJson: string;
  readonly sha256: string;
}

export const PREFIX: Prefix = Object.freeze({
  systemMessageJson: SYSTEM_MESSAGE_JSON,
  toolsJson: TOOLS_JSON,
  sha256: prefixHash(TOOLS_JSON, SYSTEM_MESSAGE_JSON),
});
