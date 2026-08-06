import { describe, expect, it } from 'vitest'
import { formatAmount, scaleAmount } from './format'

describe('formatAmount', () => {
  it('renders common cooking fractions as glyphs', () => {
    expect(formatAmount(0.25)).toBe('¼')
    expect(formatAmount(0.5)).toBe('½')
    expect(formatAmount(0.75)).toBe('¾')
  })

  it('renders a whole number plus fraction', () => {
    expect(formatAmount(1.5)).toBe('1½')
    expect(formatAmount(2.25)).toBe('2¼')
  })

  it('renders whole numbers plainly', () => {
    expect(formatAmount(2)).toBe('2')
  })

  it('rounds an arbitrary decimal (not near a known fraction) to two places', () => {
    expect(formatAmount(1.41)).toBe('1.41')
  })

  it('handles a value close to but not exactly a known fraction', () => {
    // 1/3 cup scaled can land on 0.333... — should still read as a fraction
    expect(formatAmount(1 / 3)).toBe('⅓')
  })
})

describe('scaleAmount', () => {
  it('scales proportionally to the target servings', () => {
    expect(scaleAmount(2, 4, 8)).toBe(4)
    expect(scaleAmount(2, 4, 2)).toBe(1)
  })

  it('returns the amount unchanged when servings match', () => {
    expect(scaleAmount(3, 4, 4)).toBe(3)
  })

  it('does not divide by zero for a malformed recipe servings value', () => {
    expect(scaleAmount(3, 0, 4)).toBe(3)
  })
})
