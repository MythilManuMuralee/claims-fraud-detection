/**
 * Calendar helpers for the browser demo. The server computes "today" in Asia/Kolkata, which has no daylight saving,
 * so a fixed +05:30 offset gives the same answer without needing a time zone database.
 */
const IST_OFFSET_MS = 330 * 60 * 1000
const DAY_MS = 86_400_000

export const MINUTE_MS = 60_000

/** Whole days since 1970-01-01 for a yyyy-mm-dd date. */
export function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS)
}

export function fromDayNumber(days: number): string {
  return new Date(days * DAY_MS).toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days)
}

/** DateOnly.AddYears: February 29 becomes February 28 in a non-leap target year. */
export function addYears(date: string, years: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const target = year + years
  const lastDay = new Date(Date.UTC(target, month, 0)).getUTCDate()
  return `${String(target).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}

/** DateTimeOffset.AddMonths on a UTC instant: the day of month is clamped to the target month's length. */
export function addMonths(epochMs: number, months: number): number {
  const date = new Date(epochMs)
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
  const year = Math.floor(total / 12)
  const month = total - year * 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(
    year,
    month,
    Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  )
}

/** The insurer-local (Asia/Kolkata) calendar date of an instant, as yyyy-mm-dd. */
export function insurerDate(epochMs: number): string {
  return fromDayNumber(Math.floor((epochMs + IST_OFFSET_MS) / DAY_MS))
}

export function daysBetween(earlier: string, later: string): number {
  return dayNumber(later) - dayNumber(earlier)
}

/** True for a real calendar date written exactly as yyyy-mm-dd. */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return fromDayNumber(dayNumber(value)) === value
}

export function isoTime(epochMs: number): string {
  return new Date(epochMs).toISOString()
}
