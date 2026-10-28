/**
 * Precision mass conversion and culinary formatting (Expansion §3.2.1–§3.2.2).
 *
 * Dimension guard (§3.2.2): `toGrams` and `fromGrams` accept `MassUnit` only.
 * Volume and count units are not valid input, so cross-dimension conversion
 * fails at compile time rather than relying on a runtime check.
 *
 * All intermediate math runs at full floating-point precision; rounding
 * happens ONLY inside `formatMass`, after scaling (§3.2.1).
 */

export const GRAMS_PER_OZ = 28.349523125 // exact, international avoirdupois
export const GRAMS_PER_LB = 453.59237 // exact (16 × GRAMS_PER_OZ)

export type MassUnit = 'g' | 'kg' | 'oz' | 'lb'
export type MassDisplaySystem = 'as_written' | 'g' | 'oz'

const MASS_UNITS = new Set<string>(['g', 'kg', 'oz', 'lb'])

const QUARTER_GLYPHS: Record<number, string> = {
  1: '¼',
  2: '½',
  3: '¾',
}

export function isMassUnit(unit: string | null | undefined): unit is MassUnit {
  return typeof unit === 'string' && MASS_UNITS.has(unit)
}

export function defaultMassSystemForUnit(unit: MassUnit): 'g' | 'oz' {
  return unit === 'g' || unit === 'kg' ? 'g' : 'oz'
}

export function toGrams(amount: number, unit: MassUnit): number {
  switch (unit) {
    case 'g':
      return amount
    case 'kg':
      return amount * 1000
    case 'oz':
      return amount * GRAMS_PER_OZ
    case 'lb':
      return amount * GRAMS_PER_LB
  }
}

export function fromGrams(grams: number, unit: MassUnit): number {
  switch (unit) {
    case 'g':
      return grams
    case 'kg':
      return grams / 1000
    case 'oz':
      return grams / GRAMS_PER_OZ
    case 'lb':
      return grams / GRAMS_PER_LB
  }
}

function formatQuarterOzCount(quarters: number): string {
  const whole = Math.floor(quarters / 4)
  const rem = quarters % 4
  const glyph = QUARTER_GLYPHS[rem] ?? ''
  if (whole === 0) return glyph || '0'
  return `${whole}${glyph}`
}

/**
 * Formats a gram weight in either metric (`g` / `kg`) or avoirdupois (`oz` / `lb + oz`)
 * per Expansion §3.2.1:
 * - `g` < 1000 g: nearest 1 g (scale resolution), e.g. `227 g`
 * - `g` ≥ 1000 g: `kg` to at most 2 decimals, e.g. `1.36 kg`
 * - `oz` < 16 oz: nearest ¼ oz, shown as a fraction, e.g. `8 oz`, `3¼ oz`
 * - `oz` ≥ 16 oz: `N lb M oz` (or `N lb` when M is 0), oz to nearest ¼, e.g. `1 lb 4 oz`
 */
export function formatMass(grams: number, system: 'g' | 'oz'): string {
  if (!Number.isFinite(grams) || grams <= 0) {
    return system === 'g' ? '0 g' : '0 oz'
  }

  if (system === 'g') {
    const roundedGrams = Math.max(1, Math.round(grams))
    if (roundedGrams < 1000) {
      return `${roundedGrams} g`
    }
    const kg = Math.round((grams / 1000) * 100) / 100
    return `${kg} kg`
  }

  const totalOz = grams / GRAMS_PER_OZ
  const totalQuarters = Math.max(1, Math.round(totalOz * 4))
  if (totalQuarters < 64) {
    return `${formatQuarterOzCount(totalQuarters)} oz`
  }

  const lbs = Math.floor(totalQuarters / 64)
  const remQuarters = totalQuarters % 64
  if (remQuarters === 0) {
    return `${lbs} lb`
  }
  return `${lbs} lb ${formatQuarterOzCount(remQuarters)} oz`
}

