/**
 * Byte-faithful logging proxy for the NInfer server (plan §7.2).
 * Listens on 127.0.0.1:8081 and forwards every request unchanged to
 * 127.0.0.1:8080. Each request body is saved verbatim under bodies/, and
 * one JSONL record per request (headers, body file, size) plus one per
 * response (status, size, server-reported usage) is appended to the log.
 * Nothing about the forwarded bytes is parsed or re-serialized.
 *
 * Usage: node bench/proxy/proxy.mjs
 * Env:   PROXY_PORT (8081), PROXY_TARGET_HOST (127.0.0.1),
 *        PROXY_TARGET_PORT (8080), PROXY_LOG_DIR (.tinyloop/proxy/<run-id>)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const listenPort = Number(process.env.PROXY_PORT ?? 8081);
const target = {
  host: process.env.PROXY_TARGET_HOST ?? '127.0.0.1',
  port: Number(process.env.PROXY_TARGET_PORT ?? 8080),
};
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const logDir = path.resolve(
  process.env.PROXY_LOG_DIR ?? path.join('.tinyloop', 'proxy', runId),
);
fs.mkdirSync(path.join(logDir, 'bodies'), { recursive: true });
fs.writeFileSync(
  path.join(logDir, 'meta.json'),
  JSON.stringify({ started: new Date().toISOString(), target }) + '\n',
);

/** Best-effort usage extraction: last SSE chunk carrying usage, or a JSON body. */
function extractUsage(bodyText, contentType) {
  try {
    if (contentType?.includes('text/event-stream')) {
      let usage;
      for (const line of bodyText.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        const parsed = JSON.parse(payload);
        if (parsed.usage) usage = parsed.usage;
      }
      return usage ?? null;
    }
    return JSON.parse(bodyText).usage ?? null;
  } catch (err) {
    console.warn(`proxy: usage extraction failed (${err.message}); usage recorded as null`);
    return null;
  }
}

const TOKEN_RE = /"(content|reasoning_content)":"[^"]|"tool_calls":\[/;

let seq = 0;
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    // Capture this request's number locally: `seq` keeps counting while the
    // response is in flight, so concurrent requests must not read it later.
    const n = ++seq;
    const id = String(n).padStart(4, '0');
    const startedAt = Date.now();
    let firstByteMs = null;
    // NInfer sends an empty role chunk before prefill, so the first byte says
    // nothing about prefill; firstTokenMs is the first chunk with generated
    // content, reasoning or a tool call (AiAgentGuide/NInferNotes.md, stream).
    let firstTokenMs = null;
    const bodyFile = body.length > 0 ? path.join('bodies', `${id}.req`) : null;
    if (bodyFile) fs.writeFileSync(path.join(logDir, bodyFile), body);
    fs.appendFileSync(
      path.join(logDir, 'requests.jsonl'),
      JSON.stringify({
        seq: n,
        time: new Date(startedAt).toISOString(),
        method: req.method,
        path: req.url,
        headers: req.headers,
        bodyFile,
        bodyBytes: body.length,
      }) + '\n',
    );

    const upstream = http.request(
      { host: target.host, port: target.port, method: req.method, path: req.url, headers: req.headers },
      (ures) => {
        res.writeHead(ures.statusCode, ures.headers);
        const resChunks = [];
        ures.on('data', (c) => {
          firstByteMs ??= Date.now() - startedAt;
          if (firstTokenMs === null && TOKEN_RE.test(c.toString('utf8'))) firstTokenMs = Date.now() - startedAt;
          resChunks.push(c);
          res.write(c);
        });
        ures.on('end', () => {
          res.end();
          const resBuf = Buffer.concat(resChunks);
          const resText = resBuf.toString('utf8');
          const usage = extractUsage(resText, ures.headers['content-type']);
          fs.appendFileSync(
            path.join(logDir, 'usage.jsonl'),
            JSON.stringify({
              seq: n,
              time: new Date().toISOString(),
              status: ures.statusCode,
              responseBytes: resBuf.length,
              firstByteMs,
              firstTokenMs: ures.headers['content-type']?.includes('text/event-stream') ? firstTokenMs : firstByteMs,
              totalMs: Date.now() - startedAt,
              usage,
            }) + '\n',
          );
          console.log(
            `#${id} ${req.method} ${req.url} -> ${ures.statusCode} ` +
              `req=${body.length}B res=${resBuf.length}B ttfb=${firstByteMs}ms total=${Date.now() - startedAt}ms usage=${JSON.stringify(usage)}`,
          );
        });
      },
    );
    upstream.on('error', (err) => {
      console.error(`proxy: upstream ${target.host}:${target.port} failed: ${err.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `proxy: upstream failed: ${err.message}` }));
      } else {
        res.destroy();
      }
    });
    upstream.end(body);
  });
});

server.listen(listenPort, '127.0.0.1', () => {
  console.log(`proxy: 127.0.0.1:${listenPort} -> ${target.host}:${target.port}, logs in ${logDir}`);
});