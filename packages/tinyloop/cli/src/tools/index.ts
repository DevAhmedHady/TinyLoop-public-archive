import type { ToolName } from '../prefix.js';
import { askUserTool } from './ask-user.js';
import { editTool } from './edit.js';
import { fetchTool } from './fetch.js';
import { globTool } from './glob.js';
import { grepTool } from './grep.js';
import { listTool } from './list.js';
import { readTool } from './read.js';
import { shellTool } from './shell.js';
import { newSessionTool } from './new-session.js';
import { subagentTool } from './subagent.js';
import { todoTool } from './todo.js';
import type { Tool } from './types.js';
import { writeTool } from './write.js';

export const TOOLS: Record<ToolName, Tool> = {
  read: readTool,
  write: writeTool,
  edit: editTool,
  grep: grepTool,
  glob: globTool,
  shell: shellTool,
  list: listTool,
  fetch: fetchTool,
  todo: todoTool,
  subagent: subagentTool,
  ask_user: askUserTool,
  new_session: newSessionTool,
};

/** Parameter lists, quoted in argument errors (plan §5.3 item 2). */
export const TOOL_SIGNATURES: Record<ToolName, string> = {
  read: 'read(path, offset?, limit?)',
  write: 'write(path, content)',
  edit: 'edit(path, old_string, new_string, replace_all?)',
  grep: 'grep(pattern, path?, glob?)',
  glob: 'glob(pattern)',
  shell: 'shell(command, timeout_s?)',
  list: 'list(path?, depth?)',
  fetch: 'fetch(url, max_chars?)',
  todo: 'todo(items)',
  subagent: 'subagent(task, readonly?)',
  ask_user: 'ask_user(questions)',
  new_session: 'new_session(title, task)',
};
