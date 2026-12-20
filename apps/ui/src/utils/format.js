import i18n, { t } from 'src/i18n'
/**
 * Timestamp display helpers (AGENTS.md section 12). All inputs are the raw
 * ISO strings Postgres/Fastify already return (e.g. `last_heartbeat_at`,
 * `created_at`) - nothing here talks to an API or owns any state.
 */

export function formatDateTime(iso) {
  if (!iso) return '-'
  return new Date(iso).toLocaleString()
}

const RELATIVE_UNITS = [
  ['year', 365 * 24 * 60 * 60 * 1000],
  ['month', 30 * 24 * 60 * 60 * 1000],
  ['day', 24 * 60 * 60 * 1000],
  ['hour', 60 * 60 * 1000],
  ['minute', 60 * 1000],
]

// Just the units above; anything shorter is reported as "just now" rather
// than "12 seconds ago" - second-level precision isn't meaningful for a
// heartbeat/last-updated column. Bidirectional (AGENTS_TO_DO.md,
// 2026-08-15) - a future `iso` (e.g. DevicesList.jsx's own "when does
// this reading expire") reads as "in X minutes" rather than "just now"
// for every future timestamp regardless of distance, which a naive
// diffMs < 0 check would otherwise produce.
export function formatRelativeTime(iso) {
  if (!iso) return t('never')
  const diffMs = Date.now() - new Date(iso).getTime()
  const future = diffMs < 0
  const absMs = Math.abs(diffMs)
  if (absMs < RELATIVE_UNITS[RELATIVE_UNITS.length - 1][1]) return t('just now')
  for (const [unit, unitMs] of RELATIVE_UNITS) {
    const count = Math.floor(absMs / unitMs)
    // "in 5 minutes" / "5 minutes ago" in the interface's language
    if (count >= 1)
      return new Intl.RelativeTimeFormat(i18n.resolvedLanguage, { numeric: 'always' }).format(
        future ? count : -count,
        unit,
      )
  }
  return t('just now')
}

// No heartbeat ever received (`iso` nullish) counts as stale - a device/node
// that has never reported in is not "fresh by default".
export function isStale(iso, thresholdMs) {
  if (!iso) return true
  return Date.now() - new Date(iso).getTime() > thresholdMs
}

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate()

// Today/Yesterday/date + time-to-the-minute (notification center, AGENTS.md
// section 25) - a plain `toLocaleString()` (formatDateTime above) is too
// wide and includes seconds, which don't matter for a feed sorted newest-
// first; a relative "N minutes ago" (formatRelativeTime above) is right for
// a single "last updated" field but reads badly on a long list where every
// row needs its own reference point, not "ago" repeated down the column.
// `numeric` - the date in digits (20.10.2026, 10/20/2026 - the locale's order): a narrow screen's lists.
// smartDateTimeParts - the same as [day, time], for a cell that puts them one under the other.
const smartParts = (iso, numeric) => {
  const date = new Date(iso)
  const now = new Date()
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (sameDay(date, now)) return { when: 'today', time }
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(date, yesterday)) return { when: 'yesterday', time }
  const day = date.toLocaleDateString(
    undefined,
    numeric
      ? { year: 'numeric', month: '2-digit', day: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' },
  )
  return { day, time }
}

export function smartDateTimeParts(iso, { numeric = false } = {}) {
  if (!iso) return ['-', '']
  const { when, day, time } = smartParts(iso, numeric)
  return [when === 'today' ? t('Today') : when === 'yesterday' ? t('Yesterday') : day, time]
}

export function formatSmartDateTime(iso, { numeric = false } = {}) {
  if (!iso) return '-'
  const { when, day, time } = smartParts(iso, numeric)
  if (when === 'today') return t('Today, {{time}}', { time })
  if (when === 'yesterday') return t('Yesterday, {{time}}', { time })
  return `${day}, ${time}`
}

// Converts a native <input type="datetime-local"> value (local time, no
// timezone in the string itself - the browser gives e.g.
// "2026-07-27T14:30") to a UTC ISO string for the Logs page's `from`/`to`
// query params (AGENTS.md section 29). `undefined` when the field is
// empty, so callers can spread the result straight into params without an
// extra guard.
export function localDateTimeToIso(value) {
  return value ? new Date(value).toISOString() : undefined
}

// Two-letter initials for an avatar fallback (notification center, AGENTS.md
// section 25, and the Logs page's processes tab, section 29) - `user` is
// `{display_name, username}`, falling back to username when no display
// name is set.
// Service->Database's size chart/table (AGENTS_TO_DO.md, 2026-08-30) - the
// one place table/category byte counts get turned into a human string.
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(value < 10 ? 2 : 1)} ${units[unitIndex]}`
}

export function userInitials(user) {
  // words' first letters or digits - "Claude (test)" -> "CT", not "C("
  return (user.display_name ?? user.username)
    .split(/\s+/)
    .map((part) => part.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

// Role names as people read them (roles are the users table's own,
// AGENTS.md section 13); an account without a role is a plain user.
const ROLE_LABELS = { admin: t('Administrator') }
export function userRoleLabel(user) {
  const roles = user.roles ?? []
  return roles.length > 0 ? roles.map((r) => ROLE_LABELS[r] ?? r).join(', ') : t('User')
}

// An avatar's tooltip (2026-10-11): the role and the name, e.g.
// "Administrator Anatolii Semochko". `suffix` - extra context after it
// (when, what for).
export function userTitle(user, suffix) {
  const title = `${userRoleLabel(user)} ${user.display_name ?? user.username}`
  return suffix ? `${title} · ${suffix}` : title
}

/**
 * A measured number as a person reads it: binary floating-point noise cut off
 * (0.036000000000000004 -> 0.036, 0.1 + 0.2 -> 0.3) at 12 significant digits -
 * far beyond any sensor's precision, so no real digit is lost. Not a rounding
 * to a fixed number of decimals - a device's own scale stays visible.
 */
export function formatNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value
  return Number(value.toPrecision(12))
}
