import type { ToolName } from '../prefix.js';
import { editTool } from './edit.js';
import { globTool } from './glob.js';
import { grepTool } from './grep.js';
import { readTool } from './read.js';
import { shellTool } from './shell.js';
import type { Tool } from './types.js';
import { writeTool } from './write.js';

export const TOOLS: Record<ToolName, Tool> = {
  read: readTool,
  write: writeTool,
  edit: editTool,
  grep: grepTool,
  glob: globTool,
  shell: shellTool,
};

/** Parameter lists, quoted in argument errors (plan §5.3 item 2). */
export const TOOL_SIGNATURES: Record<ToolName, string> = {
  read: 'read(path, offset?, limit?)',
  write: 'write(path, content)',
  edit: 'edit(path, old_string, new_string, replace_all?)',
  grep: 'grep(pattern, path?, glob?)',
  glob: 'glob(pattern)',
  shell: 'shell(command, timeout_s?)',
};
