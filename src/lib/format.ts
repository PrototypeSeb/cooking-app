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


/**
 * "2 Sep" — the short form Blend uses for a freezer item's keeps-until
 * date. Found by actually looking at the rendered screen: both Home and
 * Pantry were printing the raw `YYYY-MM-DD` string straight from the API,
 * which reads as a database field rather than a date and is exactly the
 * kind of machinery CLAUDE.md says never to show.
 *
 * Parses the string's own calendar components rather than going through
 * `new Date('YYYY-MM-DD')` — that parses as UTC midnight and prints the
 * PREVIOUS day in any negative-UTC-offset timezone, which is where this
 * household actually is. These are calendar dates, not instants.
 *
 * Returns the input unchanged if it isn't a plain date — better a raw
 * string than a crash or an "Invalid Date" on a screen someone is standing
 * in a kitchen reading.
 */
export function shortDateLabel(date: string | null): string {
  if (!date) return ''
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return date
  const [, year, month, day] = match
  const d = new Date(Number(year), Number(month) - 1, Number(day))
  if (Number.isNaN(d.getTime())) return date
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

// Notion's data is full of fractions ("1/2 cup", "1 1/2 tsp", "½ tsp") that
// `Number(t)` silently turns into `null` — the amount would just vanish on
// save. Handles: plain decimals, "a/b", "a b/c" mixed numbers, the common
// Unicode vulgar fractions, and a mixed unicode form like "1½". Anything
// else still returns null — never throws, never guesses.
const VULGAR_FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅕': 1 / 5,
  '⅖': 2 / 5,
  '⅗': 3 / 5,
  '⅘': 4 / 5,
  '⅙': 1 / 6,
  '⅚': 5 / 6,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
}
const VULGAR_CHARS = Object.keys(VULGAR_FRACTIONS).join('')

export function parseAmountInput(v: string): number | null {
  const t = v.trim()
  if (t === '') return null

  // Unicode vulgar fraction, optionally preceded by a whole number:
  // "½", "1½", "1 ½".
  const vulgar = t.match(new RegExp(`^(\\d+(?:\\.\\d+)?)?\\s*([${VULGAR_CHARS}])$`))
  if (vulgar) {
    const whole = vulgar[1] === undefined ? 0 : Number(vulgar[1])
    const frac = VULGAR_FRACTIONS[vulgar[2]]
    if (Number.isFinite(whole)) return whole + frac
  }

  // Mixed number: "1 1/2".
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (mixed) {
    const whole = Number(mixed[1])
    const num = Number(mixed[2])
    const den = Number(mixed[3])
    if (den !== 0) return whole + num / den
  }

  // Simple fraction: "1/2".
  const simple = t.match(/^(\d+)\/(\d+)$/)
  if (simple) {
    const num = Number(simple[1])
    const den = Number(simple[2])
    if (den !== 0) return num / den
  }

  // Plain decimal.
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

