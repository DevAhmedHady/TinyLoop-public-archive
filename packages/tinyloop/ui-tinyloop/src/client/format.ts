/** Number, size and time formats of the TinyLoop panels. */

/** 18400 → "18.4K", 864 → "864". */
export function tokens(n: number | null | undefined): string {
  if (n === null || n === undefined) return '–'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}K`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return String(Math.round(n))
}

/** Bytes as GiB with one decimal. */
export function gib(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '–'
  return (bytes / 1024 ** 3).toFixed(1)
}

/** Seconds as m:ss (or h:mm:ss). */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** Percent of a share in [0, 1]. */
export function percent(share: number | null | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return '–'
  return `${Math.round(share * 100)}%`
}

/** Model id as people say it: "qwen4-35b-a3b" → "Qwen4 35B A3B". */
export function modelName(id: string | null | undefined): string {
  if (id === null || id === undefined || id === '') return 'model'
  const base = id.split('/').at(-1) ?? id
  return base.replace(/[-_]+/gu, ' ').replace(/\b([a-z])/gu, c => c.toUpperCase())
    .replace(/\b(\d+)b\b/giu, '$1B').replace(/\ba(\d+)b\b/giu, 'A$1B')
}

/** A path with the home folder written as ~. */
export function tildePath(path: string): string {
  const match = /^([A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+/u.exec(path)
  const rest = match === null ? path : `~${path.slice(match[0].length)}`
  return rest.replace(/\\/gu, '/')
}

/** Time of day of an ISO stamp, HH:MM:SS. */
export function timeOfDay(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour12: false })
}

/** Seconds since an ISO stamp. */
export function since(iso: string, now = Date.now()): number {
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? 0 : (now - t) / 1000
}

/** Active duration in ms as "2h 15m", "42m", or "< 1m". */
export function workDuration(ms: number): string {
  if (ms <= 0) return '0m'
  const mins = Math.round(ms / 60_000)
  if (mins < 1) return '< 1m'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

/** Active duration in ms as decimal hours, e.g. "2.25 h". */
export function decimalHours(ms: number): string {
  return `${(Math.max(0, ms) / 3_600_000).toFixed(2)} h`
}
