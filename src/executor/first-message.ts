/** Deterministic first user message of a step (plan §6.3 step 2). */
import fs from 'node:fs';
import path from 'node:path';
import type { Step } from './plan.js';

export const NOTES_CAP = 600;

export function capNotes(notes: string): string {
  if (notes.length <= NOTES_CAP) return notes;
  const cut = notes.lastIndexOf('\n', NOTES_CAP - 3);
  return notes.slice(0, cut > NOTES_CAP / 2 ? cut : NOTES_CAP - 3) + '[…]';
}

export const AGENTS_MD_CAP = 2000;

/** T5.1: the workdir's AGENTS.md (or CLAUDE.md), capped; null when absent. */
export function readAgentsMd(workdir: string): string | null {
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const file = path.join(workdir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
    if (text.length <= AGENTS_MD_CAP) return `Project instructions (${name}):\n${text}`;
    return `Project instructions (${name}, first ${AGENTS_MD_CAP} of ${text.length} characters; read the file for the rest):\n${text.slice(0, AGENTS_MD_CAP)}`;
  }
  return null;
}

export function buildFirstMessage(step: Step, workdir: string, earlierNotes: { id: string; text: string }[], agentsMd: string | null = null): string {
  const out: string[] = [`# Task: ${step.title}`, '', step.instructions.trim(), '', `Working directory: ${workdir}`];
  if (step.read_first.length > 0) out.push('', 'Read these files first:', ...step.read_first.map((p) => `- ${p}`));
  out.push('', 'Only change files matching:', ...step.allowed_paths.map((p) => `- ${p}`));
  out.push('', 'When you finish, the harness will run:', ...step.verify.map((c) => `- ${c}`));
  const notes = earlierNotes
    .filter((n) => n.text.trim() !== '')
    .map((n) => `${n.id}: ${n.text.trim().replace(/\s+/g, ' ')}`)
    .join('\n');
  if (notes !== '') out.push('', 'Notes from earlier steps:', capNotes(notes));
  if (agentsMd) out.push('', agentsMd);
  return out.join('\n');
}
