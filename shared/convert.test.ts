import { describe, expect, it } from 'vitest'
import {
  defaultMassSystemForUnit,
  formatMass,
  fromGrams,
  GRAMS_PER_LB,
  GRAMS_PER_OZ,
  isMassUnit,
  toGrams,
} from './convert'

describe('shared/convert', () => {
  it('recognizes only the four canonical mass units (dimension guard)', () => {
    expect(isMassUnit('g')).toBe(true)
    expect(isMassUnit('kg')).toBe(true)
    expect(isMassUnit('oz')).toBe(true)
    expect(isMassUnit('lb')).toBe(true)

    expect(isMassUnit('fl_oz')).toBe(false)
    expect(isMassUnit('cup')).toBe(false)
    expect(isMassUnit('tbsp')).toBe(false)
    expect(isMassUnit('clove')).toBe(false)
    expect(isMassUnit(null)).toBe(false)
    expect(isMassUnit(undefined)).toBe(false)
  })

  it('converts to and from grams at full international avoirdupois precision', () => {
    expect(toGrams(1, 'oz')).toBe(GRAMS_PER_OZ)
    expect(toGrams(1, 'lb')).toBe(GRAMS_PER_LB)
    expect(toGrams(16, 'oz')).toBeCloseTo(GRAMS_PER_LB, 10)
    expect(toGrams(1.5, 'kg')).toBe(1500)
    expect(toGrams(250, 'g')).toBe(250)

    expect(fromGrams(GRAMS_PER_LB, 'lb')).toBeCloseTo(1, 10)
    expect(fromGrams(GRAMS_PER_LB, 'oz')).toBeCloseTo(16, 10)
    expect(fromGrams(1500, 'kg')).toBe(1.5)
    expect(fromGrams(250, 'g')).toBe(250)
  })

  it('maps each mass unit to its native display system', () => {
    expect(defaultMassSystemForUnit('g')).toBe('g')
    expect(defaultMassSystemForUnit('kg')).toBe('g')
    expect(defaultMassSystemForUnit('oz')).toBe('oz')
    expect(defaultMassSystemForUnit('lb')).toBe('oz')
  })

  describe('formatMass — metric (g / kg)', () => {
    it('rounds < 1000 g to nearest 1 g (scale resolution)', () => {
      // 8 oz = 226.796 g -> 227 g (§3.2.1 example)
      expect(formatMass(toGrams(8, 'oz'), 'g')).toBe('227 g')
      // 12 oz = 340.194 g -> 340 g (§3.3.2 example: 8 oz × 1.5 -> 340 g)
      expect(formatMass(toGrams(8 * 1.5, 'oz'), 'g')).toBe('340 g')
      // 1 lb = 453.592 g -> 454 g
      expect(formatMass(toGrams(1, 'lb'), 'g')).toBe('454 g')
      // 1.5 lb = 680.389 g -> 680 g
      expect(formatMass(toGrams(1.5, 'lb'), 'g')).toBe('680 g')
      // 2 lb = 907.185 g -> 907 g
      expect(formatMass(toGrams(2, 'lb'), 'g')).toBe('907 g')
    })

    it('formats >= 1000 g in kg to at most 2 decimals', () => {
      // 3 lb = 1360.777 g -> 1.36 kg (§3.2.1 example)
      expect(formatMass(toGrams(3, 'lb'), 'g')).toBe('1.36 kg')
      expect(formatMass(1000, 'g')).toBe('1 kg')
      expect(formatMass(1500, 'g')).toBe('1.5 kg')
      // Boundary: 999.6 g rounds to 1000 g -> 1 kg rather than "1000 g"
      expect(formatMass(999.6, 'g')).toBe('1 kg')
    })

    it('clamps tiny positive weights to 1 g rather than 0 g', () => {
      expect(formatMass(0.2, 'g')).toBe('1 g')
      expect(formatMass(0, 'g')).toBe('0 g')
    })
  })

  describe('formatMass — imperial (oz / lb + oz)', () => {
    it('formats < 16 oz to nearest ¼ oz with vulgar fractions', () => {
      expect(formatMass(toGrams(8, 'oz'), 'oz')).toBe('8 oz')
      expect(formatMass(toGrams(3.25, 'oz'), 'oz')).toBe('3¼ oz')
      expect(formatMass(toGrams(0.5, 'oz'), 'oz')).toBe('½ oz')
      expect(formatMass(toGrams(0.75, 'oz'), 'oz')).toBe('¾ oz')
      expect(formatMass(toGrams(8 * 1.5, 'oz'), 'oz')).toBe('12 oz')
      // 100 g = 3.527 oz -> nearest ¼ oz is 3½ oz
      expect(formatMass(100, 'oz')).toBe('3½ oz')
    })

    it('formats >= 16 oz as N lb M oz (or N lb when remainder is 0)', () => {
      // 20 oz = 1 lb 4 oz (§3.2.1 example)
      expect(formatMass(toGrams(20, 'oz'), 'oz')).toBe('1 lb 4 oz')
      expect(formatMass(toGrams(1.25, 'lb'), 'oz')).toBe('1 lb 4 oz')
      expect(formatMass(toGrams(1.5, 'lb'), 'oz')).toBe('1 lb 8 oz')
      expect(formatMass(toGrams(1, 'lb'), 'oz')).toBe('1 lb')
      expect(formatMass(toGrams(2, 'lb'), 'oz')).toBe('2 lb')
      // Boundary carry: 15.95 oz rounds to 16 oz -> 1 lb, never "0 lb 16 oz" or "16 oz"
      expect(formatMass(toGrams(15.95, 'oz'), 'oz')).toBe('1 lb')
    })
  })
})

