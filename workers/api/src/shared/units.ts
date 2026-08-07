/**
 * Quantity parsing for cookbook ingredient bullets (§5.3, §9.3's "amounts
 * from the 53 cookbook bodies"). Turns a raw bullet like
 * "2 lbs (907 g) bone-in, skinless chicken (legs and thighs)" into
 * { amount: 2, unit: 'lb', descriptor: 'bone-in, skinless chicken',
 *   prepNote: null }.
 *
 * This is intentionally a pragmatic parser, not a complete one. §5.3's
 * own rule governs what happens when it can't resolve something: amount
 * comes back `null` and the raw text survives untouched as the
 * descriptor — never dropped, never guessed at with false precision. A
 * range like "10-12 servings" is exactly this case: resolving it to a
 * single number would silently overstate precision the source doesn't
 * have, so it's treated as unparseable on purpose, not as a bug to fix.
 */

const FRACTION_MAP: Record<string, number> = {
  '¼': 0.25, '½': 0.5, '¾': 0.75,
  '⅓': 1 / 3, '⅔': 2 / 3,
  '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875,
}
const FRACTION_CHARS = Object.keys(FRACTION_MAP).join('')

/** Canonical units per §5.3, plus the freeform units actually observed in
 * the cookbook bodies (quart, package, sprig — real units the household
 * uses that §5.3's canonical list doesn't enumerate; §5.3 explicitly
 * allows "canonical enum + freeform fallback", so these pass through as
 * their own literal text rather than being forced into a wrong bucket). */
const UNIT_SYNONYMS: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', liter: 'l', liters: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup',
  clove: 'clove', cloves: 'clove',
  piece: 'piece', pieces: 'piece',
  bunch: 'bunch', bunches: 'bunch',
  can: 'can', cans: 'can',
  pinch: 'pinch', pinches: 'pinch',
  // "2 c. tomato puree" — abbreviation observed directly in a real import
  // (a real recipe's "c." never resolved to a unit at all before this,
  // landing whole in the descriptor as "c. tomato puree"). Single-letter
  // synonyms are otherwise avoided (too easy to false-positive), but this
  // one is safe: it can only ever appear immediately after the parsed
  // amount, never as the start of an ingredient name.
  c: 'cup',
  // freeform pass-through — not in §5.3's canonical list, kept as-is
  quart: 'quart', quarts: 'quart',
  package: 'package', packages: 'package',
  sprig: 'sprig', sprigs: 'sprig',
  dash: 'dash', splash: 'splash',
}

// "Pinch of kosher salt" — unlike every other unit in this file, a pinch
// is idiomatically stated unit-first with no leading number at all. This
// is the one case where inferring an amount isn't a guess (unlike a
// range, where the true value is genuinely unknown) — "a pinch of X" is
// unambiguously one pinch.
const UNIT_FIRST = /^(pinch|dash|splash)(?:es)?\s+of\s+/i

function tryRange(text: string): { amount: null; length: number } | null {
  const m = text.match(/^(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/i)
  return m ? { amount: null, length: m[0].length } : null
}

function tryMixedFraction(text: string): { amount: number; length: number } | null {
  const m = text.match(new RegExp(`^(\\d+)?\\s?([${FRACTION_CHARS}])`))
  if (!m) return null
  const whole = m[1] ? Number(m[1]) : 0
  return { amount: whole + FRACTION_MAP[m[2]], length: m[0].length }
}

function trySimpleFraction(text: string): { amount: number; length: number } | null {
  const m = text.match(/^(\d+\s+)?(\d+)\/(\d+)/)
  if (!m) return null
  const whole = m[1] ? Number(m[1].trim()) : 0
  return { amount: whole + Number(m[2]) / Number(m[3]), length: m[0].length }
}

function tryPlainNumber(text: string): { amount: number; length: number } | null {
  const m = text.match(/^\d+(?:\.\d+)?/)
  return m ? { amount: Number(m[0]), length: m[0].length } : null
}

function parseAmount(text: string): { amount: number | null; length: number } {
  return tryRange(text) ?? tryMixedFraction(text) ?? trySimpleFraction(text) ?? tryPlainNumber(text) ?? { amount: null, length: 0 }
}

export interface ParsedIngredientLine {
  amount: number | null
  unit: string | null
  descriptor: string
  prepNote: string | null
}

export function parseIngredientLine(rawLine: string): ParsedIngredientLine {
  // Parenthetical metric conversions ("2 lbs (907 g) ...") and asides
  // ("(legs and thighs)", "(optional)") are stripped wholesale rather
  // than parsed — the imperial figure outside the parens is the amount
  // of record, and re-deriving a second unit from the parenthetical would
  // add a cross-dimension conversion this codebase deliberately never
  // does (§5.3: "never convert mass↔volume").
  let text = rawLine.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()

  const unitFirst = text.match(UNIT_FIRST)
  if (unitFirst) {
    return {
      amount: 1,
      unit: UNIT_SYNONYMS[unitFirst[1].toLowerCase()],
      descriptor: text.slice(unitFirst[0].length).trim(),
      prepNote: null,
    }
  }

  const { amount, length } = parseAmount(text)
  let rest = text.slice(length).trim()

  let unit: string | null = null
  // Real bug, found live on a real import: "2 tsp. ground coriander" and
  // "2 lb. skinless, boneless chicken breasts" both produced a stray
  // leading "." on the descriptor (". ground coriander", ". skinless" —
  // the latter then split on its own comma into a garbage one-word
  // "ingredient"). Root cause was here: `[a-zA-Z.]+\b` greedily includes
  // the trailing period in the match attempt, but a period followed by a
  // space is NOT a `\b` boundary (both sides are non-word characters), so
  // the regex backtracks to match the letters only — "tsp", not "tsp." —
  // leaving the period as an orphaned first character of whatever's left.
  // Matching the period explicitly and OUTSIDE the boundary-sensitive
  // group, rather than leaning on `\b` to consume it, fixes this for every
  // abbreviated unit ("tbsp.", "oz.", "c.", …), not just the two observed.
  const unitMatch = rest.match(/^([a-zA-Z]+)\.?/)
  if (unitMatch) {
    const word = unitMatch[1].toLowerCase()
    const canonical = UNIT_SYNONYMS[word]
    if (canonical) {
      const afterUnit = rest.slice(unitMatch[0].length).trim()
      // Guard: if consuming this word leaves nothing behind, it probably
      // *was* the descriptor (a bare "2 Cups" with no ingredient name),
      // not a unit modifying one — leave it alone.
      if (afterUnit.length > 0) {
        unit = canonical
        rest = afterUnit
      }
    }
  }

  const commaIdx = rest.indexOf(',')
  const descriptor = (commaIdx >= 0 ? rest.slice(0, commaIdx) : rest).trim()
  const prepNote = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() || null : null

  return { amount, unit, descriptor, prepNote }
}

export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Exported for `import/match.ts` (Phase 4). Imported recipe lines are
 * overwhelmingly plural — "3 scallions", "2 onions", "4 chicken thighs" —
 * so any matcher that skips this misses a large share of real input. Both
 * matchers must singularize identically, which is why this is shared rather
 * than reimplemented next to the second one.
 */
export function singularize(s: string): string {
  if (s.endsWith('ies') && s.length > 4) return s.slice(0, -3) + 'y'
  if (s.endsWith('ss')) return s
  if (s.endsWith('s') && s.length > 3) return s.slice(0, -1)
  return s
}

export interface MatchCandidate {
  id: number
  name: string
}

/**
 * Matches a parsed descriptor against a small candidate set — deliberately
 * scoped by the caller to *this recipe's own linked ingredients* (~10-15
 * candidates) rather than all 389, which is what makes this precise enough
 * to trust. Prefers the longest (most specific) candidate name that
 * appears in the descriptor, so "red onion, sliced" prefers a "Red Onion"
 * candidate over a broader "Onion" one when both exist.
 */
export function matchDescriptorToIngredient(
  descriptor: string,
  candidates: MatchCandidate[],
): MatchCandidate | null {
  const normDesc = normalizeForMatch(descriptor)
  if (normDesc.length === 0) return null

  let best: MatchCandidate | null = null
  let bestLen = 0
  for (const candidate of candidates) {
    const normCand = normalizeForMatch(candidate.name)
    if (normCand.length < 3) continue
    const normCandSing = singularize(normCand)
    const isMatch = normDesc.includes(normCand) || normDesc.includes(normCandSing) || normCand.includes(normDesc)
    if (isMatch && normCand.length > bestLen) {
      best = candidate
      bestLen = normCand.length
    }
  }
  return best
}
