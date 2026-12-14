/** Commit on success; save a patch and reset on failure (TaskPlans/M2.md T2.5). */
import fs from 'node:fs';
import path from 'node:path';
import { git, head, resetHard } from './git.js';

export async function commitStep(workdir: string, plan: string, stepId: string, title: string, runId: string): Promise<string | null> {
  await git(workdir, ['add', '-A', '--', '.', ':(exclude).tinyloop']);
  const staged = (await git(workdir, ['diff', '--cached', '--name-only'])).out.trim();
  if (staged === '') return null; // nothing changed: a step may legitimately be a no-op
  const message = `tinyloop(${plan}): ${stepId} ${title}\n\nTinyLoop-Run: ${runId}\n`;
  await git(workdir, ['-c', 'user.name=TinyLoop', '-c', 'user.email=tinyloop@localhost', 'commit', '--quiet', '--no-verify', '-m', message]);
  return head(workdir);
}

export async function discardStep(workdir: string, startHead: string, patchFile: string): Promise<string | null> {
  await git(workdir, ['add', '-A', '--', '.', ':(exclude).tinyloop']);
  const diff = (await git(workdir, ['diff', '--cached', '--binary', startHead])).out;
  let saved: string | null = null;
  if (diff.trim() !== '') {
    fs.mkdirSync(path.dirname(patchFile), { recursive: true });
    fs.writeFileSync(patchFile, diff);
    saved = patchFile;
  }
  await resetHard(workdir, startHead);
  return saved;
}
