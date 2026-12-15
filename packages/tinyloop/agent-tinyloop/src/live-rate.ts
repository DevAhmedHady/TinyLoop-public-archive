/**
 * Live decode rate for the request that is streaming now. The final rate is
 * only known once the response is recorded; this one is updated on every
 * streamed delta so the panels can show tok/s while the request runs.
 * @module @deepseek-ai/dsh-agent-tinyloop/live-rate
 */

/** Counts streamed pieces after the first one and turns them into tokens per second. */
export class DecodeMeter {
  private firstAt: number | null = null
  private tokens = 0
  private lastReportAt = 0

  constructor(
    /** Called with the current rate, at most once per `intervalMs`. */
    private readonly report: (tokS: number) => void,
    private readonly intervalMs = 500,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** A new request is about to stream: forget the previous one. */
  reset(): void {
    this.firstAt = null
    this.tokens = 0
    this.lastReportAt = 0
  }

  /**
   * One streamed delta arrived. OpenAI-style local servers send one token per
   * chunk, so each non-empty delta counts as one token. Decode time starts at
   * the first delta, so time to first token is left out, as in the final rate.
   */
  push(): void {
    const t = this.now()
    if (this.firstAt === null) {
      this.firstAt = t
      return
    }
    this.tokens++
    if (t - this.lastReportAt < this.intervalMs) return
    const rate = this.rate(t)
    if (rate === null) return
    this.lastReportAt = t
    this.report(rate)
  }

  /** Tokens per second since the first delta, or null before there is enough to measure. */
  rate(t = this.now()): number | null {
    if (this.firstAt === null || this.tokens === 0) return null
    const elapsed = t - this.firstAt
    return elapsed > 0 ? this.tokens / (elapsed / 1000) : null
  }
}
