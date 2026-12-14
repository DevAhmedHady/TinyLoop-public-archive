/** Incremental Server-Sent Events parser: handles lines split across chunks. */
export class SseParser {
  private buffer = '';
  private readonly decoder = new TextDecoder('utf-8');

  /** Feed raw bytes; returns complete `data:` payloads (without `[DONE]`). */
  push(chunk: Uint8Array): string[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    return this.drain(false);
  }

  end(): string[] {
    this.buffer += this.decoder.decode();
    return this.drain(true);
  }

  private drain(final: boolean): string[] {
    const out: string[] = [];
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, '');
      this.buffer = this.buffer.slice(nl + 1);
      this.take(line, out);
    }
    if (final && this.buffer.length > 0) {
      this.take(this.buffer.replace(/\r$/, ''), out);
      this.buffer = '';
    }
    return out;
  }

  private take(line: string, out: string[]): void {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (payload === '' || payload === '[DONE]') return;
    out.push(payload);
  }
}
