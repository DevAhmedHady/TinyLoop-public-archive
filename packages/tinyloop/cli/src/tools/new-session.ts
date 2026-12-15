/** new_session(title, task) — start a separate chat (sub-session) that works on its own brief. */
import { fail, ok, str, type Tool } from './types.js';

export const newSessionTool: Tool = {
  name: 'new_session',
  async run(args, ctx) {
    const title = str(args, 'title')!.trim();
    const task = str(args, 'task')!.trim();
    if (title === '' || task === '') return fail('new_session needs a non-empty title and task');
    if (!ctx.startSession) return fail('sub-sessions are only available in the desktop app; do the work here instead');
    return ok(await ctx.startSession(title.slice(0, 80), task));
  },
};
