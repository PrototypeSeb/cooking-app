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

// The fraction glyph reads naturally on a recipe-scale quantity ("2½
// cups"). It stops making sense once the whole part is large — a
// grocery-list aggregation of "1 quart + ¼ cup" of oil landed on 1005.5 ml
// before the display-unit fix in aggregate.ts, and even a well-chosen
// display unit can still occasionally land a large sum on a fraction-glyph
// boundary. Above this cutoff there's no realistic recipe or grocery
// quantity where the extra precision of a glyph over a plain decimal
// matters, so it falls through to the decimal branch instead.
const MAX_WHOLE_FOR_FRACTION_GLYPH = 100

export function formatAmount(amount: number): string {
  const whole = Math.floor(amount)
  const remainder = amount - whole

  const fractionMatch =
    whole < MAX_WHOLE_FOR_FRACTION_GLYPH &&
    FRACTIONS.find(([value]) => Math.abs(remainder - value) < FRACTION_TOLERANCE)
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
