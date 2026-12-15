/**
 * Frozen prefix (plan §3.1, TaskPlans/M1.md T1.1).
 *
 * The system message and the six tool definitions are literal JSON text, so
 * the bytes sent to the server are under direct control. Nothing variable is
 * interpolated: no date, cwd, OS version, model name, user or git state.
 * Changing any byte here is a release event: the hash changes and PROMPT.md
 * must be updated (a unit test enforces this).
 *
 * The one exception is the OS and shell the shell tool runs (prefixFor): a
 * machine's prefix is still the same bytes on every request, but Linux and
 * macOS get bash, not PowerShell. Windows with Windows PowerShell keeps the
 * original bytes (PREFIX).
 */
import crypto from 'node:crypto';
import { osName, SHELL_KINDS, type OsName, type ShellKind } from './tools/platform.js';

/** How the prompt names a shell. */
export function shellLabel(shell: ShellKind, os: OsName): string {
  switch (shell) {
    case 'powershell':
      return 'PowerShell';
    case 'pwsh':
      return 'PowerShell 7';
    case 'bash':
      return os === 'Windows' ? 'bash (Git Bash)' : 'bash';
    case 'sh':
      return 'POSIX sh';
  }
}

export function systemPromptFor(os: OsName, shell: ShellKind): string {
  return [`You are a coding agent working in a git repository on ${os}. The shell tool runs ${shellLabel(shell, os)}.`, ...RULES].join('\n');
}

const RULES = [
  'Rules:',
  '- Do exactly the task you are given. Do not make unrelated changes.',
  '- Read a file before you edit it. Use edit for existing files and write only for new files.',
  '- Paths are relative to the working directory.',
  '- Keep shell output small: filter it, and avoid commands that print whole files or huge listings.',
  '- Tool output may be truncated. The note at the end says how to get the rest.',
  '- Run the verification commands named in the task before you finish.',
  '- If you are blocked, stop and say why in one or two sentences.',
  '- When done, reply with a short summary of what you changed and no tool call.',
];

export const SYSTEM_PROMPT = systemPromptFor('Windows', 'powershell');

export const TOOL_NAMES = ['read', 'write', 'edit', 'grep', 'glob', 'shell', 'list', 'fetch', 'todo', 'subagent', 'ask_user', 'new_session'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Literal tools JSON, fixed order. Edit with care: these bytes are the cache key. */
export function toolsJsonFor(os: OsName, shell: ShellKind): string {
  return TOOLS_JSON_TEMPLATE.replace('{shell}', shellLabel(shell, os));
}

const TOOLS_JSON_TEMPLATE =
  '[' +
  [
    '{"type":"function","function":{"name":"read","description":"Read a text file. Returns numbered lines. Use offset and limit for large files.","parameters":{"type":"object","properties":{"path":{"type":"string"},"offset":{"type":"integer","description":"First line, 1-based"},"limit":{"type":"integer","description":"Max lines (default 400)"}},"required":["path"]}}}',
    '{"type":"function","function":{"name":"write","description":"Create a new file or replace a whole file.","parameters":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}},"required":["path","content"]}}}',
    '{"type":"function","function":{"name":"edit","description":"Replace exact text in a file. old_string must match exactly once unless replace_all is true.","parameters":{"type":"object","properties":{"path":{"type":"string"},"old_string":{"type":"string"},"new_string":{"type":"string"},"replace_all":{"type":"boolean"}},"required":["path","old_string","new_string"]}}}',
    '{"type":"function","function":{"name":"grep","description":"Search file contents with a regular expression (ripgrep). Returns path:line:text.","parameters":{"type":"object","properties":{"pattern":{"type":"string"},"path":{"type":"string","description":"File or folder (default .)"},"glob":{"type":"string","description":"Filter files, e.g. *.cs"}},"required":["pattern"]}}}',
    '{"type":"function","function":{"name":"glob","description":"List files matching a glob pattern, e.g. src/**/*.ts.","parameters":{"type":"object","properties":{"pattern":{"type":"string"}},"required":["pattern"]}}}',
    '{"type":"function","function":{"name":"shell","description":"Run a {shell} command in the working directory. Returns output and exit code.","parameters":{"type":"object","properties":{"command":{"type":"string"},"timeout_s":{"type":"integer","description":"Default 120, max 600"}},"required":["command"]}}}',
    '{"type":"function","function":{"name":"list","description":"List files and directories inside a folder (default ., depth 2).","parameters":{"type":"object","properties":{"path":{"type":"string"},"depth":{"type":"integer","description":"Max depth 1..4 (default 2)"}},"required":[]}}}',
    '{"type":"function","function":{"name":"fetch","description":"Fetch a web page or documentation URL (http/https) as plain text.","parameters":{"type":"object","properties":{"url":{"type":"string"},"max_chars":{"type":"integer","description":"Default 8000, max 16000"}},"required":["url"]}}}',
    '{"type":"function","function":{"name":"todo","description":"Update the session task checklist (items: [{title, status: pending|in_progress|done}]).","parameters":{"type":"object","properties":{"items":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"status":{"type":"string","enum":["pending","in_progress","done"]}},"required":["title","status"]}}},"required":["items"]}}}',
    '{"type":"function","function":{"name":"subagent","description":"Delegate a focused research or sub-task to an isolated child agent so the main thread stays lean. Only available when Sub-agents are enabled.","parameters":{"type":"object","properties":{"task":{"type":"string"},"readonly":{"type":"boolean","description":"Default true (read-only research)"}},"required":["task"]}}}',
    '{"type":"function","function":{"name":"ask_user","description":"Ask the user interactive multiple-choice questions with clickable options instead of listing numbered options in prose.","parameters":{"type":"object","properties":{"questions":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"question":{"type":"string"},"header":{"type":"string"},"options":{"type":"array","items":{"type":"object","properties":{"label":{"type":"string"},"description":{"type":"string"}},"required":["label"]}},"multi_select":{"type":"boolean"}},"required":["id","question"]}}},"required":["questions"]}}}',
    '{"type":"function","function":{"name":"new_session","description":"Start a separate chat (sub-session) in this folder that works on its own task while this chat continues. Use when the user asks for a sub-session, or to execute a plan or a large independent piece of work. The brief must be self-contained: goal, files, steps, how to verify.","parameters":{"type":"object","properties":{"title":{"type":"string","description":"Short title, 3-6 words"},"task":{"type":"string","description":"Self-contained brief for the new chat"}},"required":["title","task"]}}}',
  ].join(',') +
  ']';

export const TOOLS_JSON = toolsJsonFor('Windows', 'powershell');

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

function makePrefix(toolsJson: string, systemPrompt: string): Prefix {
  const systemMessageJson = JSON.stringify({ role: 'system', content: systemPrompt });
  return Object.freeze({ systemMessageJson, toolsJson, sha256: prefixHash(toolsJson, systemMessageJson) });
}

/** The Windows PowerShell prefix: the original, documented in PROMPT.md. */
export const PREFIX: Prefix = makePrefix(TOOLS_JSON, SYSTEM_PROMPT);

const prefixes = new Map<string, Prefix>([['Windows|powershell', PREFIX]]);

/**
 * The prefix for a shell on an OS: fixed bytes per (OS, shell) pair.
 * @param shell - the configured shell (Config.shell).
 * @param platform - the OS the harness runs on.
 */
export function prefixFor(shell: ShellKind, platform: NodeJS.Platform = process.platform): Prefix {
  const os = osName(platform);
  const key = `${os}|${shell}`;
  let p = prefixes.get(key);
  if (!p) {
    p = makePrefix(toolsJsonFor(os, shell), systemPromptFor(os, shell));
    prefixes.set(key, p);
  }
  return p;
}

/** Every (OS, shell) prefix other than PREFIX itself, for PROMPT.md. */
export function prefixVariants(): { os: OsName; shell: ShellKind; label: string; sha256: string }[] {
  return (['win32', 'linux', 'darwin'] as const).flatMap((platform) =>
    SHELL_KINDS.filter((shell) => !(platform === 'win32' && shell === 'powershell')).map((shell) => ({
      os: osName(platform),
      shell,
      label: shellLabel(shell, osName(platform)),
      sha256: prefixFor(shell, platform).sha256,
    })),
  );
}
