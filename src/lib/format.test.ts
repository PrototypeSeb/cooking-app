import { describe, expect, it } from 'vitest'
import { currentWeekDates, dayChipLabel, formatAmount, isToday, scaleAmount } from './format'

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

  it('regression: a large aggregated total does not render an absurd fraction glyph', () => {
    // The live household "Other" bucket showed "neutral oil — 1005½ ml"
    // for a summed 1 quart + ¼ cup — a real amount, but 4-digit-magnitude
    // fraction-glyph precision reads as nonsense. §8.4a review, Priority
    // Issue #2. (aggregate.ts's display-unit fix means a real mixed-unit
    // oil sum no longer lands anywhere near this magnitude, but formatAmount
    // itself still needs the cap as a backstop for any other large total.)
    expect(formatAmount(1005.5)).toBe('1005.5')
  })

  it('still renders the fraction glyph for a normal-magnitude recipe amount', () => {
    expect(formatAmount(99.5)).toBe('99½')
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

describe('dayChipLabel', () => {
  it('renders a short weekday label for an assigned date', () => {
    expect(dayChipLabel('2026-08-11')).toBe('Tue')
  })

  it('is not shifted by a negative-UTC-offset timezone', () => {
    // 2026-08-09 is a Sunday — a UTC-parsed Date in a US timezone would
    // print Saturday instead if this used `new Date('2026-08-09')`.
    expect(dayChipLabel('2026-08-09')).toBe('Sun')
  })

  it('returns a neutral label for a meal still floating in the pool', () => {
    expect(dayChipLabel(null)).toBe('Unassigned')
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

describe('currentWeekDates', () => {
  it('returns 7 consecutive dates starting Monday', () => {
    const dates = currentWeekDates(new Date(2026, 7, 6)) // Thursday, Aug 6 2026
    expect(dates).toEqual(['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-08', '2026-08-09'])
  })

  it('anchors to the same Monday when given that week\'s Sunday', () => {
    const dates = currentWeekDates(new Date(2026, 7, 9)) // Sunday
    expect(dates[0]).toBe('2026-08-03')
    expect(dates[6]).toBe('2026-08-09')
  })
})
