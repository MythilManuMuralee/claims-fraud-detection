export const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

/** Local calendar date (yyyy-mm-dd) for date inputs. Compute at render time, not module load. */
export function localDateString(now: Date = new Date(), offsetDays = 0) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

/** Reduce "14:30:00" (or "14:30") to "14:30". */
export function formatTime(value: string | null | undefined) {
  if (!value) return ''
  const match = /^(\d{1,2}):(\d{2})/.exec(value)
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : value
}

/** "UnderInvestigation" -> "Under investigation". */
export function humanizeStatus(status: string) {
  const words = status.replaceAll(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** "flag_for_fraud" -> "Flag for fraud". */
export function humanizeAction(action: string) {
  const words = action.replaceAll('_', ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function formatBytes(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function naturesFor(policyType?: string) {
  const options: Record<string, string[]> = {
    Auto: ['Accident', 'Theft'],
    Health: ['Medical', 'Accident'],
    Home: ['Property Damage', 'Theft', 'Natural Disaster'],
  }
  return policyType ? (options[policyType] ?? []) : []
}
