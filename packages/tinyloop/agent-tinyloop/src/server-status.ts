/**
 * Read-only status of the local model server for the TinyLoop sidebar card and
 * inspector (TinyLoop GUI redesign). Polls only GET endpoints NInfer serves:
 * `/health`, `/v1/models`, `/metrics` (Prometheus text) and `/slots`. It never
 * sends anything that changes the server. Other OpenAI-compatible servers
 * usually answer only `/v1/models`; the missing figures stay null.
 * @module @deepseek-ai/dsh-agent-tinyloop/server-status
 */

/** One status sample. */
export interface ServerStatus {
  /** Provider id the status belongs to (the route's provider). */
  readonly provider: string
  readonly baseUrl: string
  /** `host:port` for display. */
  readonly address: string
  readonly online: boolean
  readonly version: string | null
  readonly model: string | null
  readonly contextWindow: number | null
  /** NInfer host context tier, bytes. */
  readonly hostUsedBytes: number | null
  readonly hostCapacityBytes: number | null
  /** Decode speed: the live slot rate while generating, else the last rate seen while generating. */
  readonly decodeTokS: number | null
  /** Whether a request is being processed now. */
  readonly busy: boolean
  /** Server-wide share of prompt tokens served from cache since it started. */
  readonly cachedShare: number | null
  readonly checkedAt: string
  readonly error: string | null
}

type Fetch = typeof fetch

/** Parse the Prometheus text exposition into metric → value (labels ignored, first sample wins). */
export function parseMetrics(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue
    const match = /^([a-zA-Z_:][\w:]*)(?:\{[^}]*\})?\s+(\S+)/u.exec(line)
    const name = match?.[1]
    if (name === undefined || out.has(name)) continue
    const value = Number(match?.[2])
    if (Number.isFinite(value)) out.set(name, value)
  }
  return out
}

/** The server root for a base URL such as `http://127.0.0.1:8080/v1`. */
export function serverRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/u, '').replace(/\/v1$/u, '')
}

async function getJson(fetchImpl: Fetch, url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetchImpl(url, { signal })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res.json() as Promise<unknown>
}

async function getText(fetchImpl: Fetch, url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetchImpl(url, { signal })
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

/** Polls one server; `sample()` returns the latest status. */
export class ServerProbe {
  private lastRate: number | null = null

  constructor(
    readonly provider: string,
    readonly baseUrl: string,
    private readonly headers: Record<string, string> = {},
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  /** Record a decode rate measured by the engine for its own request. */
  noteDecodeRate(tokS: number): void {
    if (tokS > 0) this.lastRate = Math.round(tokS)
  }

  async sample(timeoutMs = 2500): Promise<ServerStatus> {
    const root = serverRoot(this.baseUrl)
    const signal = AbortSignal.timeout(timeoutMs)
    const address = (() => {
      try {
        return new URL(root).host
      } catch {
        return root
      }
    })()
    const base = {
      provider: this.provider, baseUrl: this.baseUrl, address,
      version: null, model: null, contextWindow: null, hostUsedBytes: null, hostCapacityBytes: null,
      decodeTokS: null, busy: false, cachedShare: null, checkedAt: new Date().toISOString(),
    }
    const fetchWith: Fetch = (input, init) =>
      this.fetchImpl(input, { ...init, headers: { ...this.headers, ...init?.headers as Record<string, string> } })
    let model: string | null = null
    let contextWindow: number | null = null
    try {
      const models = await getJson(fetchWith, `${this.baseUrl.replace(/\/+$/u, '')}/models`, signal) as { data?: { id?: unknown; context_length?: unknown; context_window?: unknown }[] }
      const first = models.data?.[0]
      model = typeof first?.id === 'string' ? first.id : null
      const ctx = first?.context_window ?? first?.context_length
      contextWindow = typeof ctx === 'number' ? ctx : null
    } catch (error) {
      return { ...base, online: false, error: error instanceof Error ? error.message : String(error) }
    }
    const [health, metricsText, slotsText] = await Promise.all([
      getText(fetchWith, `${root}/health`, signal),
      getText(fetchWith, `${root}/metrics`, signal),
      getText(fetchWith, `${root}/slots`, signal),
    ])
    let version: string | null = null
    try {
      const parsed = health === null ? null : JSON.parse(health) as { version?: unknown }
      version = typeof parsed?.version === 'string' ? parsed.version : null
    } catch { /* not JSON */ }
    const metrics = metricsText === null ? new Map<string, number>() : parseMetrics(metricsText)
    let busy = false
    let slotRate: number | null = null
    try {
      const slots = slotsText === null ? [] : JSON.parse(slotsText) as { is_processing?: unknown; tokens_per_second?: unknown }[]
      for (const slot of Array.isArray(slots) ? slots : []) {
        if (slot.is_processing === true) {
          busy = true
          if (typeof slot.tokens_per_second === 'number' && slot.tokens_per_second > 0) slotRate = slot.tokens_per_second
        }
      }
    } catch { /* not JSON */ }
    if (slotRate !== null) this.lastRate = Math.round(slotRate)
    const prompt = metrics.get('ninfer_prompt_tokens_total')
    const cached = metrics.get('ninfer_prompt_tokens_cached_total')
    return {
      ...base,
      online: true,
      version,
      model,
      contextWindow,
      hostUsedBytes: metrics.get('ninfer_host_context_used_bytes') ?? null,
      hostCapacityBytes: metrics.get('ninfer_host_context_capacity_bytes') ?? null,
      decodeTokS: this.lastRate,
      busy,
      cachedShare: prompt !== undefined && cached !== undefined && prompt > 0 ? cached / prompt : null,
      error: null,
    }
  }
}
