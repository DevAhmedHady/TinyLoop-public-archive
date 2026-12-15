/** fetch(url, max_chars?) — fetch a web page or documentation URL as plain text. */
import { capText } from './cap.js';
import { fail, int, ok, str, type Tool } from './types.js';

const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_CHARS = 8000;
const MAX_ALLOWED_CHARS = 16_000;

/** Convert HTML to readable plain text by removing scripts/styles and collapsing whitespace. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|pre|br)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export const fetchTool: Tool = {
  name: 'fetch',
  async run(args, ctx) {
    const rawUrl = str(args, 'url')!.trim();
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return fail(`invalid URL: ${rawUrl}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fail(`only http:// and https:// URLs are supported (got ${parsed.protocol})`);
    }
    const maxChars = Math.min(MAX_ALLOWED_CHARS, Math.max(500, int(args, 'max_chars') ?? DEFAULT_MAX_CHARS));
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const signal = AbortSignal.any([ctx.signal, timeout]);
    let response: Response;
    try {
      response = await fetch(parsed.href, {
        method: 'GET',
        headers: { accept: 'text/markdown, text/plain, text/html, application/json;q=0.9, */*;q=0.1', 'user-agent': 'TinyLoop/0.2' },
        signal,
      });
    } catch (error) {
      return fail(`fetch failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) return fail(`HTTP ${response.status} ${response.statusText} for ${parsed.href}`);
    const contentType = response.headers.get('content-type') ?? '';
    const body = await response.text();
    const text = /text\/html/i.test(contentType) ? htmlToText(body) : body.trim();
    const capped = capText(text, { maxLines: 250, maxChars, keep: 'head' });
    const footer = capped.truncated ? `\n[truncated to ${maxChars} chars of ${text.length}]` : '';
    return ok(capped.text === '' ? '(empty response)' : `${capped.text}${footer}`);
  },
};
