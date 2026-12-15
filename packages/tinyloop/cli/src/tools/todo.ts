/** todo(items) — track a structured task checklist within the current session. */
import { ok, ToolArgError, type Tool, type TodoItem } from './types.js';

const VALID_STATUS = new Set(['pending', 'in_progress', 'done']);

const ICON: Record<TodoItem['status'], string> = {
  pending: '[ ]',
  in_progress: '[~]',
  done: '[x]',
};

export const todoTool: Tool = {
  name: 'todo',
  async run(args, ctx) {
    const raw = args['items'];
    if (!Array.isArray(raw)) throw new ToolArgError('parameter "items" must be an array of { title, status }');
    const next: TodoItem[] = [];
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null) {
        throw new ToolArgError('each todo item must be an object with "title" and "status"');
      }
      const item = entry as Record<string, unknown>;
      const title = typeof item['title'] === 'string' ? item['title'].trim() : '';
      const status = typeof item['status'] === 'string' && VALID_STATUS.has(item['status']) ? item['status'] : 'pending';
      if (title === '') throw new ToolArgError('each todo item needs a non-empty "title"');
      next.push({ title, status: status as TodoItem['status'] });
    }
    if (ctx.todos) {
      ctx.todos.length = 0;
      for (const item of next) ctx.todos.push(item);
    }
    if (next.length === 0) return ok('Checklist cleared.');
    const done = next.filter((i) => i.status === 'done').length;
    const lines = next.map((i) => `${ICON[i.status]} ${i.title}`);
    return ok(`Checklist (${done}/${next.length} done):\n${lines.join('\n')}`);
  },
};
