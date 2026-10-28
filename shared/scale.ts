/**
 * Dynamic recipe scaling and culinary fraction formatting (Expansion §3.3.1–§3.3.2).
 *
 * Rules (§3.3.2):
 * - `tsp` / `tbsp` / `cup`: Round to nearest culinary fraction (⅛ ¼ ⅓ ½ ⅔ ¾).
 *   Promote `tsp → tbsp` at ≥ 3 tsp and `tbsp → cup` at ≥ 4 tbsp (¼ cup),
 *   ONLY if the result lands on a clean fraction; otherwise show as a compound
 *   (`5 tbsp + 1 tsp`).
 * - Mass (`g`, `kg`, `oz`, `lb`): Full precision → `formatMass` (§3.2.1).
 * - Count (`clove`, `piece`, `can`, `egg`, …): Nearest ½, minimum ½. If
 *   rounding moved the value more than 10%, prefix with `"about "`.
 * - `pinch` / `dash` / `splash`: Never scaled. Shown as written plus `"to taste"`.
 * - No amount (`amount === null`): `"amount not specified"`. Never scaled, never hidden.
 */

import {
  defaultMassSystemForUnit,
  formatMass,
  isMassUnit,
  toGrams,
  type MassDisplaySystem,
  type MassUnit,
} from './convert'

export const SCALE_PRESETS = [0.5, 1, 2, 3] as const

const CULINARY_FRACTIONS: ReadonlyArray<{ value: number; glyph: string }> = [
  { value: 0, glyph: '' },
  { value: 1 / 8, glyph: '⅛' },
  { value: 1 / 4, glyph: '¼' },
  { value: 1 / 3, glyph: '⅓' },
  { value: 1 / 2, glyph: '½' },
  { value: 2 / 3, glyph: '⅔' },
  { value: 3 / 4, glyph: '¾' },
  { value: 1, glyph: '' },
]

const QUARTER_FRACTIONS: ReadonlyArray<{ value: number; glyph: string }> = [
  { value: 0, glyph: '' },
  { value: 0.25, glyph: '¼' },
  { value: 0.5, glyph: '½' },
  { value: 0.75, glyph: '¾' },
  { value: 1, glyph: '' },
]

const UNSCALED_TASTE_UNITS = new Set(['pinch', 'dash', 'splash'])
const SPOON_CUP_UNITS = new Set(['tsp', 'tbsp', 'cup'])
const OTHER_VOLUME_UNITS = new Set(['fl_oz', 'quart', 'ml', 'l'])

const INVARIANT_UNIT_LABELS: Record<string, string> = {
  tsp: 'tsp',
  tbsp: 'tbsp',
  oz: 'oz',
  lb: 'lb',
  g: 'g',
  kg: 'kg',
  ml: 'ml',
  l: 'l',
  fl_oz: 'fl oz',
}

const IRREGULAR_PLURALS: Record<string, string> = {
  bunch: 'bunches',
  pinch: 'pinches',
  dash: 'dashes',
  splash: 'splashes',
  box: 'boxes',
  leaf: 'leaves',
}

const FRACTION_MATCH_TOLERANCE = 0.015

export function pluralizeUnit(unit: string, numericAmount: number): string {
  if (unit in INVARIANT_UNIT_LABELS) {
    return INVARIANT_UNIT_LABELS[unit]
  }
  if (numericAmount <= 1) {
    return unit
  }
  if (unit in IRREGULAR_PLURALS) {
    return IRREGULAR_PLURALS[unit]
  }
  if (unit.endsWith('s')) {
    return unit
  }
  return `${unit}s`
}

/**
 * Formats a positive number rounded to the nearest culinary fraction
 * (⅛, ¼, ⅓, ½, ⅔, ¾). Clamps tiny positive values to ⅛ so a scaled
 * measurement never vanishes to 0.
 */
export function formatCulinaryFraction(value: number): {
  text: string
  numeric: number
  exact: boolean
} {
  if (!Number.isFinite(value) || value <= 0) {
    return { text: '0', numeric: 0, exact: true }
  }

  let whole = Math.floor(value)
  const rem = value - whole

  let best = CULINARY_FRACTIONS[0]
  let bestDiff = Math.abs(rem - best.value)
  for (const cand of CULINARY_FRACTIONS) {
    const diff = Math.abs(rem - cand.value)
    if (diff < bestDiff) {
      best = cand
      bestDiff = diff
    }
  }

  const exact = bestDiff <= FRACTION_MATCH_TOLERANCE

  if (best === CULINARY_FRACTIONS[CULINARY_FRACTIONS.length - 1]) {
    whole += 1
    return { text: `${whole}`, numeric: whole, exact }
  }

  if (whole === 0 && best.value === 0) {
    return { text: '⅛', numeric: 1 / 8, exact: false }
  }

  const numeric = whole + best.value
  const text = whole > 0 ? `${whole}${best.glyph}` : best.glyph
  return { text, numeric, exact }
}

function landsOnQuarterOrHalf(value: number): { text: string; numeric: number } | null {
  let whole = Math.floor(value + FRACTION_MATCH_TOLERANCE)
  const rem = value - whole
  for (const cand of QUARTER_FRACTIONS) {
    if (Math.abs(rem - cand.value) <= FRACTION_MATCH_TOLERANCE) {
      if (cand.value === 1) {
        whole += 1
        return { text: `${whole}`, numeric: whole }
      }
      const numeric = whole + cand.value
      if (numeric <= 0) return null
      const text = whole > 0 ? `${whole}${cand.glyph}` : cand.glyph
      return { text, numeric }
    }
  }
  return null
}

function landsOnHalf(value: number): { text: string; numeric: number } | null {
  const doubled = Math.round(value * 2)
  if (doubled <= 0) return null
  if (Math.abs(value - doubled / 2) > FRACTION_MATCH_TOLERANCE) return null
  const whole = Math.floor(doubled / 2)
  const isHalf = doubled % 2 === 1
  const text = isHalf ? (whole > 0 ? `${whole}½` : '½') : `${whole}`
  return { text, numeric: doubled / 2 }
}

/**
 * Checks whether a value in cups (from `tbsp >= 4`) lands cleanly on a
 * standard cup fraction (¼, ½, ¾, 1, or ≥ 1 cup with ⅛). Note that `⅓ cup`
 * (5⅓ tbsp = 16 tsp) is intentionally kept as `5 tbsp + 1 tsp` when promoting
 * from `tsp`/`tbsp` per the §3.3.2 table example (`5 tbsp + 1 tsp`).
 */
function tryPromoteTbspToCup(scaledTbsp: number): string | null {
  if (scaledTbsp < 4 - FRACTION_MATCH_TOLERANCE) return null
  const cups = scaledTbsp / 16
  const quarterMatch = landsOnQuarterOrHalf(cups)
  if (quarterMatch) {
    return `${quarterMatch.text} ${pluralizeUnit('cup', quarterMatch.numeric)}`
  }
  if (cups >= 1 - FRACTION_MATCH_TOLERANCE) {
    const eighthRounded = Math.round(cups * 8) / 8
    if (Math.abs(cups - eighthRounded) <= FRACTION_MATCH_TOLERANCE) {
      const formatted = formatCulinaryFraction(eighthRounded)
      return `${formatted.text} ${pluralizeUnit('cup', formatted.numeric)}`
    }
  }
  return null
}

function formatCompoundTbspAndTsp(totalTsp: number): string {
  const wholeTbsp = Math.floor((totalTsp + FRACTION_MATCH_TOLERANCE) / 3)
  const remTsp = totalTsp - wholeTbsp * 3

  if (wholeTbsp <= 0) {
    const tspFormatted = formatCulinaryFraction(totalTsp)
    return `${tspFormatted.text} tsp`
  }

  if (remTsp <= FRACTION_MATCH_TOLERANCE) {
    return `${wholeTbsp} tbsp`
  }

  const tspFormatted = formatCulinaryFraction(remTsp)
  // If rounding the remainder carried it up to 3 tsp (= 1 tbsp), fold it in
  if (Math.abs(tspFormatted.numeric - 3) <= FRACTION_MATCH_TOLERANCE) {
    return `${wholeTbsp + 1} tbsp`
  }

  return `${wholeTbsp} tbsp + ${tspFormatted.text} tsp`
}

function formatSpoonOrCup(amount: number, unit: 'tsp' | 'tbsp' | 'cup', scale: number): string {
  const raw = amount * scale

  if (unit === 'tsp') {
    if (raw < 3 - FRACTION_MATCH_TOLERANCE) {
      const formatted = formatCulinaryFraction(raw)
      return `${formatted.text} tsp`
    }
    const asTbsp = raw / 3
    const cupPromoted = tryPromoteTbspToCup(asTbsp)
    if (cupPromoted) return cupPromoted

    const halfTbspMatch = landsOnHalf(asTbsp)
    if (halfTbspMatch) {
      return `${halfTbspMatch.text} tbsp`
    }
    return formatCompoundTbspAndTsp(raw)
  }

  if (unit === 'tbsp') {
    if (raw < 0.5 - FRACTION_MATCH_TOLERANCE) {
      const asTsp = raw * 3
      const formatted = formatCulinaryFraction(asTsp)
      return `${formatted.text} tsp`
    }
    const cupPromoted = tryPromoteTbspToCup(raw)
    if (cupPromoted) return cupPromoted

    const halfTbspMatch = landsOnHalf(raw)
    if (halfTbspMatch) {
      return `${halfTbspMatch.text} tbsp`
    }
    return formatCompoundTbspAndTsp(raw * 3)
  }

  // unit === 'cup'
  if (raw < 0.125 - FRACTION_MATCH_TOLERANCE) {
    return formatCompoundTbspAndTsp(raw * 48)
  }
  const formatted = formatCulinaryFraction(raw)
  return `${formatted.text} ${pluralizeUnit('cup', formatted.numeric)}`
}

function formatHalfStepCount(value: number): string {
  const halves = Math.round(value * 2)
  const whole = Math.floor(halves / 2)
  const isHalf = halves % 2 === 1
  if (!isHalf) return `${whole}`
  return whole > 0 ? `${whole}½` : '½'
}

function formatCountAmount(amount: number, unit: string | null, scale: number): string {
  const raw = amount * scale
  const rounded = Math.max(0.5, Math.round(raw * 2) / 2)
  const movedMoreThan10Pct = raw > 0 && Math.abs(rounded - raw) / raw > 0.1 + 1e-9
  const prefix = movedMoreThan10Pct ? 'about ' : ''
  const numText = formatHalfStepCount(rounded)

  if (!unit || unit === 'each') {
    return `${prefix}${numText}`
  }
  return `${prefix}${numText} ${pluralizeUnit(unit, rounded)}`
}

function formatScaledMass(amount: number, unit: MassUnit, scale: number, massDisplay: MassDisplaySystem): string {
  const scaledAmount = amount * scale
  const grams = toGrams(scaledAmount, unit)

  if (massDisplay === 'g' || massDisplay === 'oz') {
    return formatMass(grams, massDisplay)
  }

  // 'as_written': preserve clean quarter/half pounds when originally written in 'lb'
  // (e.g. "1½ lb" in the §3.3.3 wireframe), otherwise delegate to `formatMass` in the
  // unit's native system.
  if (unit === 'lb') {
    const cleanLb = landsOnQuarterOrHalf(scaledAmount)
    if (cleanLb && scaledAmount >= 0.25 - FRACTION_MATCH_TOLERANCE) {
      return `${cleanLb.text} lb`
    }
  }
  return formatMass(grams, defaultMassSystemForUnit(unit))
}

export interface ScalableIngredientInput {
  amount: number | null
  unit: string | null
}

export interface ScaledIngredientResult {
  text: string
  isMass: boolean
  effectiveMassSystem: 'g' | 'oz' | null
  isUnspecified: boolean
  isUnscaledTaste: boolean
}

/**
 * Computes the formatted measurement string for an ingredient row at `scale`
 * and `massDisplay` (with optional per-row mass system override for tap-to-convert,
 * §3.2.3).
 */
export function formatScaledIngredient(
  ingredient: ScalableIngredientInput,
  scale: number = 1,
  massDisplay: MassDisplaySystem = 'as_written',
  rowMassOverride?: 'g' | 'oz' | null,
): ScaledIngredientResult {
  const { amount, unit } = ingredient
  const normalizedUnit = unit?.trim().toLowerCase() || null

  if (normalizedUnit && UNSCALED_TASTE_UNITS.has(normalizedUnit)) {
    const baseAmt = amount !== null && amount > 0 ? formatCulinaryFraction(amount) : null
    const unitWord = pluralizeUnit(normalizedUnit, baseAmt?.numeric ?? 1)
    const written = baseAmt ? `${baseAmt.text} ${unitWord}` : unitWord
    return {
      text: `${written}, to taste`,
      isMass: false,
      effectiveMassSystem: null,
      isUnspecified: false,
      isUnscaledTaste: true,
    }
  }

  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return {
      text: 'amount not specified',
      isMass: false,
      effectiveMassSystem: null,
      isUnspecified: true,
      isUnscaledTaste: false,
    }
  }

  if (isMassUnit(normalizedUnit)) {
    const targetSystem: MassDisplaySystem = rowMassOverride ?? massDisplay
    const effectiveSystem: 'g' | 'oz' =
      targetSystem === 'as_written' ? defaultMassSystemForUnit(normalizedUnit) : targetSystem
    return {
      text: formatScaledMass(amount, normalizedUnit, scale, targetSystem),
      isMass: true,
      effectiveMassSystem: effectiveSystem,
      isUnspecified: false,
      isUnscaledTaste: false,
    }
  }

  if (normalizedUnit && SPOON_CUP_UNITS.has(normalizedUnit)) {
    return {
      text: formatSpoonOrCup(amount, normalizedUnit as 'tsp' | 'tbsp' | 'cup', scale),
      isMass: false,
      effectiveMassSystem: null,
      isUnspecified: false,
      isUnscaledTaste: false,
    }
  }

  if (normalizedUnit && OTHER_VOLUME_UNITS.has(normalizedUnit)) {
    const scaled = amount * scale
    if (normalizedUnit === 'ml' || normalizedUnit === 'l') {
      const ml = normalizedUnit === 'l' ? scaled * 1000 : scaled
      const roundedMl = Math.max(1, Math.round(ml))
      const text = roundedMl >= 1000 ? `${Math.round((ml / 1000) * 100) / 100} l` : `${roundedMl} ml`
      return {
        text,
        isMass: false,
        effectiveMassSystem: null,
        isUnspecified: false,
        isUnscaledTaste: false,
      }
    }
    const formatted = formatCulinaryFraction(scaled)
    return {
      text: `${formatted.text} ${pluralizeUnit(normalizedUnit, formatted.numeric)}`,
      isMass: false,
      effectiveMassSystem: null,
      isUnspecified: false,
      isUnscaledTaste: false,
    }
  }

  return {
    text: formatCountAmount(amount, normalizedUnit, scale),
    isMass: false,
    effectiveMassSystem: null,
    isUnspecified: false,
    isUnscaledTaste: false,
  }
}

/**
 * Formats a scale factor for UI chips and the Cook Mode drawer handle (§3.1.8),
 * e.g. `0.5 → "½×"`, `1 → "1×"`, `2 → "2×"`, `1.5 → "1½×"`.
 */
export function formatScaleFactor(scale: number): string {
  if (Math.abs(scale - 0.5) < 0.01) return '½×'
  if (Math.abs(scale - 1) < 0.01) return '1×'
  if (Math.abs(scale - 2) < 0.01) return '2×'
  if (Math.abs(scale - 3) < 0.01) return '3×'

  const halfMatch = landsOnHalf(scale)
  if (halfMatch) return `${halfMatch.text}×`

  const rounded = Math.round(scale * 100) / 100
  return `${rounded}×`
}

