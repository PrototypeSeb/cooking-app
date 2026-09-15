import { describe, expect, it } from 'vitest'
import { formatAmount, isToday } from './format'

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

  it('regression: does not append a fraction glyph to a large whole number', () => {
    // Live-confirmed bug: a mixed-unit aggregate landing on 1005.5 rendered
    // as "1005½" instead of a plain rounded decimal.
    expect(formatAmount(1005.5)).toBe('1005.5')
  })

  it('still renders a fraction glyph just under the ceiling', () => {
    expect(formatAmount(99.5)).toBe('99½')
  })

  it('rounds plainly right at and above the ceiling', () => {
    expect(formatAmount(100.5)).toBe('100.5')
  })
})

describe('isToday', () => {
  it('is true when the assigned date matches the given now', () => {
    expect(isToday('2026-08-06', new Date(2026, 7, 6, 9, 0))).toBe(true)
  })

  it('is false for a different date', () => {
    expect(isToday('2026-08-05', new Date(2026, 7, 6, 9, 0))).toBe(false)
  })

  it('is false for an unassigned meal', () => {
    expect(isToday(null, new Date(2026, 7, 6))).toBe(false)
  })
})

