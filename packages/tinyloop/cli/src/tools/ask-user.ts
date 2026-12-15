/** ask_user(questions) — ask the user interactive multiple-choice questions (Claude Desktop style). */
import { fail, ok, ToolArgError, type AskUserQuestion, type Tool } from './types.js';

export const askUserTool: Tool = {
  name: 'ask_user',
  async run(args, ctx) {
    const raw = args['questions'];
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new ToolArgError('parameter "questions" must be a non-empty array of question objects');
    }
    const questions: AskUserQuestion[] = [];
    for (let i = 0; i < raw.length; i++) {
      const entry = raw[i];
      if (typeof entry !== 'object' || entry === null) {
        throw new ToolArgError('each question must be an object with "id" and "question"');
      }
      const q = entry as Record<string, unknown>;
      const id = typeof q['id'] === 'string' && q['id'].trim() !== '' ? q['id'].trim() : `q${i + 1}`;
      const question = typeof q['question'] === 'string' ? q['question'].trim() : '';
      if (question === '') throw new ToolArgError('each question needs a non-empty "question" text');
      const header = typeof q['header'] === 'string' && q['header'].trim() !== '' ? q['header'].trim() : undefined;
      const multiSelect = q['multi_select'] === true;
      let options: { label: string; description?: string }[] | undefined;
      if (Array.isArray(q['options'])) {
        options = [];
        for (const opt of q['options']) {
          if (typeof opt === 'string' && opt.trim() !== '') {
            options.push({ label: opt.trim() });
          } else if (typeof opt === 'object' && opt !== null) {
            const o = opt as Record<string, unknown>;
            const label = typeof o['label'] === 'string' ? o['label'].trim() : '';
            if (label === '') continue;
            const description = typeof o['description'] === 'string' && o['description'].trim() !== ''
              ? o['description'].trim()
              : undefined;
            options.push({ label, ...description === undefined ? {} : { description } });
          }
        }
        if (options.length === 0) options = undefined;
      }
      questions.push({
        id,
        question,
        ...header === undefined ? {} : { header },
        ...options === undefined ? {} : { options },
        ...multiSelect ? { multiSelect: true } : {},
      });
    }
    if (!ctx.askUser) {
      return fail('interactive questions are unavailable in this environment; ask the user directly in your reply.');
    }
    const answers = await ctx.askUser(questions, ctx.signal);
    return ok(JSON.stringify({ answers }));
  },
};
