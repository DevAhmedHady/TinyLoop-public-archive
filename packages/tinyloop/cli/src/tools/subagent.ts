/** subagent(task, readonly?) — delegate a focused sub-task to an isolated child session. */
import { bool, fail, ok, str, type Tool } from './types.js';

export const subagentTool: Tool = {
  name: 'subagent',
  async run(args, ctx) {
    const task = str(args, 'task')!.trim();
    if (task === '') return fail('subagent requires a non-empty task description');
    const readonly = bool(args, 'readonly') ?? true;
    if (!ctx.runSubagent) {
      return fail('sub-agents are disabled for this chat. Enable "Sub-agents" in the chat box, or handle the task directly.');
    }
    const summary = await ctx.runSubagent(task, readonly);
    return ok(summary);
  },
};
