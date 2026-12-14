/** Append-only JSONL transcript, one record per request, response and tool run. */
import fs from 'node:fs';
import path from 'node:path';

export class Transcript {
  constructor(readonly file: string | null) {
    if (file) fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  write(type: string, data: Record<string, unknown>): void {
    if (!this.file) return;
    fs.appendFileSync(this.file, JSON.stringify({ time: new Date().toISOString(), type, ...data }) + '\n');
  }
}
