/** Scripted OpenAI-compatible server for tests: records bodies, replays responses. */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ScriptedTurn {
  content?: string;
  toolCalls?: { name: string; arguments: string; id?: string }[];
  finishReason?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; cached_tokens?: number };
  /** Split the SSE text into chunks of this many bytes. */
  chunkBytes?: number;
  status?: number;
}

export interface FakeServer {
  url: string;
  bodies: string[];
  close(): Promise<void>;
}

export function sseFor(t: ScriptedTurn): string {
  const events: unknown[] = [];
  if (t.content) {
    const half = Math.ceil(t.content.length / 2);
    events.push({ choices: [{ index: 0, delta: { role: 'assistant', content: t.content.slice(0, half) } }] });
    if (t.content.length > half) events.push({ choices: [{ index: 0, delta: { content: t.content.slice(half) } }] });
  }
  (t.toolCalls ?? []).forEach((c, index) => {
    const cut = Math.floor(c.arguments.length / 2);
    events.push({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: c.id ?? `call_${index}`, type: 'function', function: { name: c.name, arguments: c.arguments.slice(0, cut) } }] } }] });
    events.push({ choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: c.arguments.slice(cut) } }] } }] });
  });
  events.push({ choices: [{ index: 0, delta: {}, finish_reason: t.finishReason ?? ((t.toolCalls ?? []).length > 0 ? 'tool_calls' : 'stop') }] });
  const u = t.usage ?? { prompt_tokens: 100, completion_tokens: 10, cached_tokens: 90 };
  events.push({ choices: [], usage: { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens, prompt_tokens_details: { cached_tokens: u.cached_tokens ?? 0 } } });
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
}

export async function startFakeServer(script: ScriptedTurn[] | ((body: string, i: number) => ScriptedTurn)): Promise<FakeServer> {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const i = bodies.length;
      bodies.push(body);
      const turn = typeof script === 'function' ? script(body, i) : (script[i] ?? { content: 'done' });
      if (turn.status && turn.status !== 200) {
        res.writeHead(turn.status, { 'content-type': 'application/json' });
        res.end(turn.content ?? '{"error":"scripted"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const text = Buffer.from(sseFor(turn));
      const size = turn.chunkBytes ?? text.length;
      let off = 0;
      const write = (): void => {
        if (off >= text.length) {
          res.end();
          return;
        }
        res.write(text.subarray(off, off + size));
        off += size;
        setImmediate(write);
      };
      write();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    bodies,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
