import { describe, expect, it } from 'vitest'
import { formatScaleFactor, formatScaledIngredient } from './scale'

describe('shared/scale', () => {
  describe('tsp / tbsp / cup rules (§3.3.2)', () => {
    it('rounds to the nearest culinary fraction (⅛ ¼ ⅓ ½ ⅔ ¾) below promotion threshold', () => {
      // §3.3.2 example: ½ tsp × 3 -> 1½ tsp
      expect(formatScaledIngredient({ amount: 0.5, unit: 'tsp' }, 3).text).toBe('1½ tsp')
      expect(formatScaledIngredient({ amount: 0.25, unit: 'tsp' }, 0.5).text).toBe('⅛ tsp')
      expect(formatScaledIngredient({ amount: 1, unit: 'tsp' }, 1 / 3).text).toBe('⅓ tsp')
      expect(formatScaledIngredient({ amount: 1, unit: 'tsp' }, 2 / 3).text).toBe('⅔ tsp')
      expect(formatScaledIngredient({ amount: 0.5, unit: 'tsp' }, 1.5).text).toBe('¾ tsp')
    })

    it('promotes tsp -> tbsp at >= 3 tsp when landing on a clean fraction, or shows a compound', () => {
      // Exact tbsp promotions
      expect(formatScaledIngredient({ amount: 1, unit: 'tsp' }, 3).text).toBe('1 tbsp')
      expect(formatScaledIngredient({ amount: 1.5, unit: 'tsp' }, 3).text).toBe('1½ tbsp')
      expect(formatScaledIngredient({ amount: 2, unit: 'tsp' }, 3).text).toBe('2 tbsp')

      // Compound when not landing on a clean tbsp fraction (§3.3.2 example: 5 tbsp + 1 tsp)
      expect(formatScaledIngredient({ amount: 8, unit: 'tsp' }, 2).text).toBe('5 tbsp + 1 tsp')
      expect(formatScaledIngredient({ amount: 2, unit: 'tsp' }, 2).text).toBe('1 tbsp + 1 tsp')
      expect(formatScaledIngredient({ amount: 2.5, unit: 'tsp' }, 2).text).toBe('1 tbsp + 2 tsp')
    })

    it('promotes tbsp -> cup at >= 4 tbsp (¼ cup) only when landing on a clean cup fraction', () => {
      // §3.3.2 example: 8 tbsp × 2 -> 1 cup
      expect(formatScaledIngredient({ amount: 8, unit: 'tbsp' }, 2).text).toBe('1 cup')
      expect(formatScaledIngredient({ amount: 2, unit: 'tbsp' }, 2).text).toBe('¼ cup')
      expect(formatScaledIngredient({ amount: 4, unit: 'tbsp' }, 2).text).toBe('½ cup')
      expect(formatScaledIngredient({ amount: 6, unit: 'tbsp' }, 2).text).toBe('¾ cup')
      expect(formatScaledIngredient({ amount: 8, unit: 'tbsp' }, 3).text).toBe('1½ cups')

      // Non-fraction cup stays in tbsp (or compound tbsp + tsp)
      expect(formatScaledIngredient({ amount: 2.5, unit: 'tbsp' }, 2).text).toBe('5 tbsp')
      expect(formatScaledIngredient({ amount: 8 / 3, unit: 'tbsp' }, 2).text).toBe('5 tbsp + 1 tsp')
    })

    it('formats cups with culinary fractions and steps down below ⅛ cup', () => {
      expect(formatScaledIngredient({ amount: 1, unit: 'cup' }, 0.5).text).toBe('½ cup')
      expect(formatScaledIngredient({ amount: 1, unit: 'cup' }, 1 / 3).text).toBe('⅓ cup')
      expect(formatScaledIngredient({ amount: 1, unit: 'cup' }, 2).text).toBe('2 cups')
      expect(formatScaledIngredient({ amount: 0.75, unit: 'cup' }, 2).text).toBe('1½ cups')
      // ¼ cup × ⅓ = 1/12 cup (< ⅛ cup) -> 1 tbsp + 1 tsp
      expect(formatScaledIngredient({ amount: 0.25, unit: 'cup' }, 1 / 3).text).toBe('1 tbsp + 1 tsp')
    })
  })

  describe('Mass rules (§3.2.1 & §3.3.2)', () => {
    it('scales at full precision and formats in oz, g, or as_written', () => {
      // §3.3.2 example: 8 oz × 1.5 -> 12 oz / 340 g
      expect(formatScaledIngredient({ amount: 8, unit: 'oz' }, 1.5, 'oz').text).toBe('12 oz')
      expect(formatScaledIngredient({ amount: 8, unit: 'oz' }, 1.5, 'g').text).toBe('340 g')

      // §3.3.3 wireframe example: 0.75 lb × 2 -> 1½ lb (as_written) or 680 g (g)
      expect(formatScaledIngredient({ amount: 0.75, unit: 'lb' }, 2, 'as_written').text).toBe('1½ lb')
      expect(formatScaledIngredient({ amount: 0.75, unit: 'lb' }, 2, 'g').text).toBe('680 g')
      expect(formatScaledIngredient({ amount: 0.75, unit: 'lb' }, 2, 'oz').text).toBe('1 lb 8 oz')

      // Per-row override flips just that row
      const flipped = formatScaledIngredient({ amount: 8, unit: 'oz' }, 1, 'as_written', 'g')
      expect(flipped.text).toBe('227 g')
      expect(flipped.isMass).toBe(true)
      expect(flipped.effectiveMassSystem).toBe('g')
    })
  })

  describe('Count rules (§3.3.2)', () => {
    it('rounds to nearest ½ with minimum ½ and adds "about" when rounding moves > 10%', () => {
      // §3.3.2 examples: 3 cloves × ½ -> 1½ cloves; 1 can × ½ -> ½ can
      expect(formatScaledIngredient({ amount: 3, unit: 'clove' }, 0.5).text).toBe('1½ cloves')
      expect(formatScaledIngredient({ amount: 1, unit: 'can' }, 0.5).text).toBe('½ can')
      expect(formatScaledIngredient({ amount: 3, unit: 'clove' }, 2).text).toBe('6 cloves')

      // 1 clove × ⅓ = 0.333 -> rounds to ½ (50% move > 10%) -> "about ½ clove"
      expect(formatScaledIngredient({ amount: 1, unit: 'clove' }, 1 / 3).text).toBe('about ½ clove')
      // 4 cloves × ⅓ = 1.333 -> rounds to 1½ (12.5% move > 10%) -> "about 1½ cloves"
      expect(formatScaledIngredient({ amount: 4, unit: 'clove' }, 1 / 3).text).toBe('about 1½ cloves')
      // 5 cloves × ⅓ = 1.667 -> rounds to 1½ (10.0% move, not > 10%) -> "1½ cloves"
      expect(formatScaledIngredient({ amount: 5, unit: 'clove' }, 1 / 3).text).toBe('1½ cloves')

      // Bare count (unit: null or 'each') omits unit word
      expect(formatScaledIngredient({ amount: 4, unit: null }, 0.5).text).toBe('2')
      expect(formatScaledIngredient({ amount: 6, unit: 'each' }, 0.5).text).toBe('3')
    })
  })

  describe('Unscaled taste units & missing amounts (§3.3.2)', () => {
    it('never scales pinch / dash / splash and appends "to taste"', () => {
      const pinch1x = formatScaledIngredient({ amount: 1, unit: 'pinch' }, 1)
      const pinch3x = formatScaledIngredient({ amount: 1, unit: 'pinch' }, 3)
      expect(pinch1x.text).toBe('1 pinch, to taste')
      expect(pinch3x.text).toBe('1 pinch, to taste')
      expect(pinch3x.isUnscaledTaste).toBe(true)

      expect(formatScaledIngredient({ amount: 1, unit: 'dash' }, 2).text).toBe('1 dash, to taste')
      expect(formatScaledIngredient({ amount: 1, unit: 'splash' }, 0.5).text).toBe('1 splash, to taste')
    })

    it('renders null amounts as "amount not specified" at any scale', () => {
      const res = formatScaledIngredient({ amount: null, unit: null }, 2)
      expect(res.text).toBe('amount not specified')
      expect(res.isUnspecified).toBe(true)
    })
  })

  describe('Other volume units (fl_oz, quart, ml, l)', () => {
    it('scales fl_oz as volume (never mass) and preserves quarts/ml', () => {
      const flOz = formatScaledIngredient({ amount: 48, unit: 'fl_oz' }, 0.5, 'g')
      expect(flOz.text).toBe('24 fl oz')
      expect(flOz.isMass).toBe(false)

      expect(formatScaledIngredient({ amount: 1, unit: 'quart' }, 2).text).toBe('2 quarts')
    })
  })

  describe('formatScaleFactor', () => {
    it('formats preset and custom scale factors cleanly', () => {
      expect(formatScaleFactor(0.5)).toBe('½×')
      expect(formatScaleFactor(1)).toBe('1×')
      expect(formatScaleFactor(1.5)).toBe('1½×')
      expect(formatScaleFactor(2)).toBe('2×')
      expect(formatScaleFactor(3)).toBe('3×')
      expect(formatScaleFactor(1.25)).toBe('1.25×')
    })
  })
})

