import { describe, expect, it } from 'vitest'
import { classifyPair } from './duplicates'

/**
 * The comparison is the whole substance of the duplicates endpoint, and
 * its failure mode is asymmetric. A MISS costs a duplicate that stays in
 * the data until someone notices it. A FALSE POSITIVE invites an
 * irreversible merge — `ingredient.merge` hard-deletes the source row and
 * moves its recipe links (D-27, D-28) — so it can destroy a real
 * ingredient. Precision wins every time it conflicts with recall.
 *
 * Most of the negative cases below are not hypothetical: they are pairs a
 * looser earlier version actually reported when run over the real 486-row
 * ingredients table. That run returned 160 pairs and almost none were
 * duplicates, which is what forced the rules this file now pins.
 */
describe('classifyPair — the same thing, named twice', () => {
  it('calls a plural and its singular identical', () => {
    expect(classifyPair('Scallions', 'Scallion')).toBe('identical')
  })

  it('ignores case and punctuation', () => {
    // An apostrophe becomes a space, so "Sam's" splits into "sam"+"s"
    // while "Sams" does not. Brand and store names carry most of the
    // apostrophes here, and they are exactly the rows people retype.
    expect(classifyPair('Sam’s Club Olive Oil', 'sams club olive oil')).toBe('identical')
  })

  it('treats a leading qualifier as the same ingredient', () => {
    expect(classifyPair('Olive Oil', 'Extra Virgin Olive Oil')).toBe('contained')
    expect(classifyPair('Fresh Parsley', 'Parsley')).toBe('contained')
  })
})

describe('classifyPair — adding a word usually makes it a DIFFERENT ingredient', () => {
  // Every pair in this block was reported as a duplicate by the earlier,
  // looser version. All of them are real, distinct ingredients.
  it.each([
    ['Avocado', 'Avocado Oil'],
    ['Bacon', 'Turkey Bacon'],
    ['Banana', 'Banana Chips'],
    ['Milk', 'Almond Milk (Unsweetened)'],
    ['Apple Cider Vinegar', 'Apples'],
    ['Flour', 'All Purpose Flour'],
    ['Artichokes', 'Spinach Artichoke Dip (Store-Bought)'],
  ])('does not pair %s with %s', (a, b) => {
    expect(classifyPair(a, b)).toBeNull()
  })

  it('keeps sesame oil out of olive oil despite the shared head noun', () => {
    expect(classifyPair('Olive Oil', 'Sesame Oil')).toBeNull()
  })

  it('does not pair two things that merely share a word', () => {
    expect(classifyPair('Red Onion', 'Red Wine Vinegar')).toBeNull()
    expect(classifyPair('Chicken Thigh', 'Chicken Stock')).toBeNull()
    expect(classifyPair('Turmeric', 'Cinnamon')).toBeNull()
  })
})

describe('classifyPair — parentheticals', () => {
  it('does not merge the tomato varieties, which differ only in the parenthetical', () => {
    // A version that stripped "(...)" collapsed these to one "tomato" and
    // proposed all three pairs — against 44 recipe lines that point at
    // them as distinct ingredients. See duplicates.ts's note.
    expect(classifyPair('Tomato (Big)', 'Tomato (Roma)')).toBeNull()
    expect(classifyPair('Tomato (Cherry)', 'Tomato (Roma)')).toBeNull()
    expect(classifyPair('Plantains (Green)', 'Plantains (Ripe/Yellow)')).toBeNull()
    expect(classifyPair('Strawberries', 'Strawberries (Frozen)')).toBeNull()
  })

  it('does not pair two unrelated things sharing a packaging note', () => {
    expect(classifyPair('Guacamole (Store-Bought)', 'Hummus (Store-Bought)')).toBeNull()
    expect(classifyPair('Gatorade (Variety Pack)', 'Sparkling Water (Flavored, Variety Pack)')).toBeNull()
  })
})

describe('classifyPair — stated limits', () => {
  it('does NOT catch a pure spelling variant', () => {
    // "Greek Yogurt" vs "Greek Yoghurt" needs edit distance, which is a
    // real feature rather than a threshold tweak. Asserted so the limit is
    // recorded rather than rediscovered as a bug.
    expect(classifyPair('Greek Yogurt', 'Greek Yoghurt')).toBeNull()
  })

  it('does not let a name made only of weak words match everything', () => {
    expect(classifyPair('Fresh', 'Organic')).toBeNull()
  })
})
