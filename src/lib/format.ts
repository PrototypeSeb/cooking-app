/**
 * Ingredient-amount formatting for the serving scaler (§6.3). Common
 * cooking fractions render as fractions (not "0.33 cup") since that's how
 * a recipe actually reads; anything else rounds to at most two decimals
 * with trailing zeros stripped.
 */
const FRACTIONS: Array<[number, string]> = [
  [0.125, '⅛'],
  [0.25, '¼'],
  [0.333, '⅓'],
  [0.375, '⅜'],
  [0.5, '½'],
  [0.625, '⅝'],
  [0.667, '⅔'],
  [0.75, '¾'],
  [0.875, '⅞'],
]
const FRACTION_TOLERANCE = 0.02

/**
 * Design-critique finding (2026-08-09, `.impeccable/critique/`): a large
 * mixed-unit grocery total (see `aggregate.ts`'s `pickDisplayUnit`) could
 * still land a hair past a whole number — e.g. 1005.5 — and the fraction
 * glyph below has no sense of magnitude, so it rendered "1005½". A recipe
 * calls for "1½ cups"; nobody reads quantities in whole-number-plus-glyph
 * form at four digits. Below this ceiling a glyph reads as a real cooking
 * fraction; at or above it, plain rounded decimal is the honest format.
 */
const FRACTION_GLYPH_CEILING = 100

export function formatAmount(amount: number): string {
  const whole = Math.floor(amount)
  const remainder = amount - whole

  const fractionMatch = whole < FRACTION_GLYPH_CEILING
    ? FRACTIONS.find(([value]) => Math.abs(remainder - value) < FRACTION_TOLERANCE)
    : undefined
  if (fractionMatch) {
    const [, glyph] = fractionMatch
    return whole > 0 ? `${whole}${glyph}` : glyph
  }

  const rounded = Math.round(amount * 100) / 100
  return rounded.toString()
}

export function scaleAmount(amount: number, recipeServings: number, targetServings: number): number {
  if (recipeServings <= 0) return amount
  return amount * (targetServings / recipeServings)
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/**
 * §6.1's day chip — "Tue" for an assigned meal, or a neutral label for
 * one still floating in the pool. Parses the date string's own calendar
 * components rather than going through `new Date('YYYY-MM-DD')` (which
 * parses as UTC midnight and can print the *previous* day in a
 * negative-UTC-offset timezone) — the plan's dates are calendar dates,
 * not instants, so this must never be timezone-sensitive.
 */
export function dayChipLabel(assignedDate: string | null): string {
  if (assignedDate === null) return 'Unassigned'
  const [year, month, day] = assignedDate.split('-').map(Number)
  return DAY_LABELS[new Date(year, month - 1, day).getDay()]
}

/** True when `assignedDate` is today's calendar date, for the §6.1 "Tonight" callout. */
export function isToday(assignedDate: string | null, now: Date = new Date()): boolean {
  if (assignedDate === null) return false
  const todayStr = toDateString(now)
  return assignedDate === todayStr
}

function toDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * The current Monday–Sunday, as 'YYYY-MM-DD' strings, for the §6.7 day
 * picker. Local-calendar based (not UTC, unlike the server's
 * weekStartDate) — these are days a household experiences in its own
 * timezone, not instants that need to agree with the server's boundary
 * calculation; assignedDate is stored and rendered as an opaque date
 * string either way.
 */
export function currentWeekDates(now: Date = new Date()): string[] {
  const day = now.getDay() // 0 = Sunday .. 6 = Saturday
  const diffToMonday = day === 0 ? -6 : 1 - day
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday)
  return Array.from({ length: 7 }, (_, i) => toDateString(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)))
}
