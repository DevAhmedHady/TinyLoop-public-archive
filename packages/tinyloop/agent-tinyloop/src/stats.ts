/**
 * Per-session run statistics and raw request bodies for the TinyLoop panels
 * (TinyLoop GUI redesign). Everything is derived from files the engine already
 * writes under `<dataDir>/runs/<sessionId>/`: the TinyLoop transcript
 * (`transcript.jsonl`, the same records the CLI writes) and the request bodies
 * captured just before each send (`requests/<seq>.json`).
 * @module @deepseek-ai/dsh-agent-tinyloop/stats
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** One model request as the transcript records it. */
export interface RequestRecord {
  /** 1-based position among this session's requests. */
  readonly seq: number
  readonly time: string
  readonly prefix: string
  /** Messages in the conversation when the request was sent. */
  readonly messages: number
  readonly requestBytes: number | null
  readonly promptTokens: number | null
  readonly cachedTokens: number | null
  readonly completionTokens: number | null
  readonly firstByteMs: number | null
  readonly totalMs: number | null
  readonly toolCalls: number
  readonly finishReason: string | null
  /** Whether a request body was captured for it. */
  readonly hasBody: boolean
}

/** Summary for the inspector. */
export interface RunStats {
  readonly sessionId: string
  /** Prefix hash of the latest request; empty before the first. */
  readonly prefix: string
  /** Consecutive requests, ending with the latest, sent under that same prefix. */
  readonly prefixStableRequests: number
  readonly requests: number
  readonly toolCalls: number
  /** Prompt tokens of the latest request, split into cached and new, plus its output. */
  readonly context: { readonly prompt: number; readonly cached: number; readonly fresh: number; readonly output: number }
  /** Totals over all requests. */
  readonly totals: { readonly prompt: number; readonly cached: number; readonly output: number }
  readonly lastFirstByteMs: number | null
  /** Output tokens per second of the latest request, after its first byte. */
  readonly lastDecodeTokS: number | null
  readonly maxTurns: number
}

/** One local calendar day of active working time. */
export interface DayWorkHours {
  /** Local calendar date (`YYYY-MM-DD`). */
  readonly date: string
  /** Active working time in milliseconds (idle gaps excluded, overlapping sessions merged). */
  readonly activeMs: number
  /** Number of sessions with activity on this day. */
  readonly sessions: number
}

/** Per-day active working hours report for a session or project. */
export interface WorkHoursReport {
  /** Total active working time in milliseconds across all days. */
  readonly totalMs: number
  /** Idle gap threshold in minutes used to split active blocks. */
  readonly idleGapMinutes: number
  /** Per-day breakdown, newest day first. */
  readonly days: readonly DayWorkHours[]
}

/** Default idle gap (15 min): gaps longer than this do not count as active working time. */
export const DEFAULT_IDLE_GAP_MS = 15 * 60 * 1000

const BODY_KEEP = 200

interface Line { type?: string; [key: string]: unknown }

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** File-backed stats for one data folder. */
export class RunFiles {
  constructor(private readonly runsDir: string, private readonly maxTurns: number) {}

  /**
   * Prompt tokens of the first request of recent sessions: the smallest is the prefix plus a short message.
   * @returns the smallest such count, or null before any session ran.
   */
  startTokens(): number | null {
    if (!existsSync(this.runsDir)) return null
    let best: number | null = null
    const recent = readdirSync(this.runsDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => entry.name).slice(-40)
    for (const id of recent) {
      const first = this.requests(id)[0]?.promptTokens
      if (typeof first === 'number' && first > 0 && (best === null || first < best)) best = first
    }
    return best
  }

  dir(sessionId: string): string {
    if (!/^[\w.-]+$/u.test(sessionId)) throw new Error(`tinyloop: unsafe session id ${JSON.stringify(sessionId)}`)
    return join(this.runsDir, sessionId)
  }

  /** Requests sent so far, oldest first. */
  requests(sessionId: string): RequestRecord[] {
    const file = join(this.dir(sessionId), 'transcript.jsonl')
    if (!existsSync(file)) return []
    const bodies = new Set(this.bodyNames(sessionId))
    const out: RequestRecord[] = []
    let open: { time: string; prefix: string; messages: number } | undefined
    const close = (response?: Line): void => {
      if (open === undefined) return
      const usage = (response?.usage ?? null) as Record<string, unknown> | null
      const seq = out.length + 1
      out.push({
        seq,
        time: open.time,
        prefix: open.prefix,
        messages: open.messages,
        requestBytes: num(response?.requestBytes),
        promptTokens: num(usage?.promptTokens),
        cachedTokens: num(usage?.cachedTokens),
        completionTokens: num(usage?.completionTokens),
        firstByteMs: num(response?.firstByteMs),
        totalMs: num(response?.totalMs),
        toolCalls: Array.isArray(response?.toolCalls) ? response.toolCalls.length : 0,
        finishReason: typeof response?.finishReason === 'string' ? response.finishReason : null,
        hasBody: bodies.has(bodyName(seq)),
      })
      open = undefined
    }
    for (const raw of readFileSync(file, 'utf8').split('\n')) {
      if (raw.trim() === '') continue
      let line: Line
      try {
        line = JSON.parse(raw) as Line
      } catch {
        continue
      }
      if (line.type === 'request') {
        close()
        open = {
          time: typeof line.time === 'string' ? line.time : '',
          prefix: typeof line.prefix === 'string' ? line.prefix : '',
          messages: num(line.messages) ?? 0,
        }
      } else if (line.type === 'response') {
        close(line)
      } else if (line.type === 'error' || line.type === 'end') {
        close()
      }
    }
    close()
    return out
  }

  /** Inspector summary. */
  stats(sessionId: string): RunStats {
    const requests = this.requests(sessionId)
    const last = requests.at(-1)
    // While a request is in flight it has no usage yet: show the latest one that has.
    const answered = requests.findLast(r => r.promptTokens !== null) ?? last
    let stable = 0
    for (let i = requests.length - 1; i >= 0 && requests[i]?.prefix === last?.prefix; i--) stable++
    const sum = (pick: (r: RequestRecord) => number | null): number => requests.reduce((total, r) => total + (pick(r) ?? 0), 0)
    const prompt = answered?.promptTokens ?? 0
    const cached = Math.min(prompt, answered?.cachedTokens ?? 0)
    const decodeMs = answered?.totalMs != null && answered.firstByteMs != null ? answered.totalMs - answered.firstByteMs : null
    const output = answered?.completionTokens ?? 0
    return {
      sessionId,
      prefix: last?.prefix ?? '',
      prefixStableRequests: stable,
      requests: requests.length,
      toolCalls: sum(r => r.toolCalls),
      context: { prompt, cached, fresh: prompt - cached, output },
      totals: { prompt: sum(r => r.promptTokens), cached: sum(r => r.cachedTokens), output: sum(r => r.completionTokens) },
      lastFirstByteMs: answered?.firstByteMs ?? null,
      lastDecodeTokS: decodeMs !== null && decodeMs > 0 && output > 1 ? Math.round((output - 1) / (decodeMs / 1000)) : null,
      maxTurns: this.maxTurns,
    }
  }

  /** Save the exact body of the next request (its seq is the number of requests already recorded + 1). */
  saveBody(sessionId: string, seq: number, body: string): void {
    const dir = join(this.dir(sessionId), 'requests')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, bodyName(seq)), body)
    const names = this.bodyNames(sessionId)
    for (const old of names.slice(0, Math.max(0, names.length - BODY_KEEP))) rmSync(join(dir, old), { force: true })
  }

  /** The exact bytes of one request, if kept. */
  body(sessionId: string, seq: number): string | undefined {
    const file = join(this.dir(sessionId), 'requests', bodyName(seq))
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  }

  /**
   * Per-day active working hours across one or more sessions, derived from
   * their transcript timestamps with idle-gap splitting and interval union.
   * @param sessionIds - session ids to include.
   * @param idleGapMs - gaps longer than this start a new active block.
   * @returns per-day working hours report, newest day first.
   */
  workHours(sessionIds: readonly string[], idleGapMs = DEFAULT_IDLE_GAP_MS): WorkHoursReport {
    const bySession = new Map<string, number[]>()
    for (const id of sessionIds) {
      let file: string
      try {
        file = join(this.dir(id), 'transcript.jsonl')
      } catch {
        continue
      }
      if (!existsSync(file)) continue
      const times: number[] = []
      for (const raw of readFileSync(file, 'utf8').split('\n')) {
        if (raw.trim() === '') continue
        try {
          const line = JSON.parse(raw) as { time?: unknown }
          if (typeof line.time === 'string') {
            const ms = Date.parse(line.time)
            if (Number.isFinite(ms)) times.push(ms)
          }
        } catch {
          // Ignore partial or malformed transcript lines.
        }
      }
      if (times.length > 0) bySession.set(id, times)
    }
    return computeWorkHours(bySession, idleGapMs)
  }

  private bodyNames(sessionId: string): string[] {
    const dir = join(this.dir(sessionId), 'requests')
    return existsSync(dir) ? readdirSync(dir).filter(f => /^\d{5}\.json$/u.test(f)).sort() : []
  }
}

function bodyName(seq: number): string {
  return `${String(seq).padStart(5, '0')}.json`
}

function localDateKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function nextLocalMidnight(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

/**
 * Compute per-day active working hours from session event timestamps.
 * Consecutive events within `idleGapMs` form an active interval; intervals
 * across sessions are merged (interval union) so concurrent chats are never
 * double-counted, then split at local midnight boundaries.
 * @param bySession - map of session id to event timestamps in epoch ms.
 * @param idleGapMs - idle threshold in ms (default 15 minutes).
 * @returns total and per-day active working time, newest day first.
 */
export function computeWorkHours(
  bySession: ReadonlyMap<string, readonly number[]>,
  idleGapMs = DEFAULT_IDLE_GAP_MS,
): WorkHoursReport {
  const intervals: [number, number][] = []
  const sessionsByDay = new Map<string, Set<string>>()

  const noteDay = (day: string, sessionId: string): void => {
    let set = sessionsByDay.get(day)
    if (set === undefined) {
      set = new Set<string>()
      sessionsByDay.set(day, set)
    }
    set.add(sessionId)
  }

  for (const [sessionId, rawTimes] of bySession) {
    if (rawTimes.length === 0) continue
    const sorted = [...rawTimes].filter(Number.isFinite).sort((a, b) => a - b)
    if (sorted.length === 0) continue
    const [first, ...rest] = sorted
    if (first === undefined) continue
    let start = first
    let end = first
    noteDay(localDateKey(start), sessionId)
    for (const t of rest) {
      noteDay(localDateKey(t), sessionId)
      if (t - end <= idleGapMs) {
        end = t
      } else {
        intervals.push([start, end])
        start = t
        end = t
      }
    }
    intervals.push([start, end])
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: [number, number][] = []
  for (const [start, end] of intervals) {
    const prev = merged.at(-1)
    if (prev !== undefined && start <= prev[1]) {
      if (end > prev[1]) prev[1] = end
    } else {
      merged.push([start, end])
    }
  }

  const msByDay = new Map<string, number>()
  for (const [start, end] of merged) {
    let cursor = start
    while (cursor < end) {
      const day = localDateKey(cursor)
      const boundary = Math.min(end, nextLocalMidnight(cursor))
      msByDay.set(day, (msByDay.get(day) ?? 0) + (boundary - cursor))
      cursor = boundary
    }
    if (start === end) {
      const day = localDateKey(start)
      if (!msByDay.has(day)) msByDay.set(day, 0)
    }
  }

  const allDays = new Set<string>([...msByDay.keys(), ...sessionsByDay.keys()])
  const days: DayWorkHours[] = [...allDays]
    .sort((a, b) => b.localeCompare(a))
    .map(date => ({
      date,
      activeMs: msByDay.get(date) ?? 0,
      sessions: sessionsByDay.get(date)?.size ?? 0,
    }))
  const totalMs = days.reduce((sum, day) => sum + day.activeMs, 0)
  return { totalMs, idleGapMinutes: Math.round(idleGapMs / 60_000), days }
}
