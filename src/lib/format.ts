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

export function formatAmount(amount: number): string {
  const whole = Math.floor(amount)
  const remainder = amount - whole

  const fractionMatch = FRACTIONS.find(([value]) => Math.abs(remainder - value) < FRACTION_TOLERANCE)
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
