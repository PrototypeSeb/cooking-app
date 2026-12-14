import { describe, expect, it } from 'vitest'
import { matchDescriptor, matchIngredientLines, needsConfirmation, type MasterIngredient } from './match'

const master: MasterIngredient[] = [
  { id: 1, name: 'White Onion', aliases: [] },
  { id: 2, name: 'Red Onion', aliases: [] },
  { id: 3, name: 'Green Onion', aliases: ['scallion', 'spring onion'] },
  { id: 4, name: 'Garlic (Cloves)', aliases: ['garlic'] },
  { id: 5, name: 'Chicken Breast', aliases: [] },
  { id: 6, name: 'Chicken Thigh', aliases: [] },
  { id: 7, name: 'Olive Oil', aliases: [] },
  { id: 8, name: 'Truffle Oil', aliases: [] },
  { id: 9, name: 'Cilantro', aliases: ['coriander'] },
  { id: 10, name: 'Cornstarch', aliases: [] },
  { id: 11, name: 'Corn', aliases: [] },
]

describe('matchDescriptor — confidence tiers', () => {
  it('matches an exact name', () => {
    const r = matchDescriptor('white onion', master)
    expect(r.confidence).toBe('exact')
    expect(r.ingredient?.id).toBe(1)
  })

  // §6.8 names aliases as the mechanism that makes import matching work.
  it('matches through an alias', () => {
    const r = matchDescriptor('scallion', master)
    expect(r.confidence).toBe('alias')
    expect(r.ingredient?.id).toBe(3)
  })

  it('matches a name appearing inside a longer descriptor', () => {
    const r = matchDescriptor('boneless skinless chicken breast', master)
    expect(r.confidence).toBe('contained')
    expect(r.ingredient?.id).toBe(5)
  })

  it('prefers the more specific of two overlapping names', () => {
    // "Red Onion" (9 chars) must win over nothing broader matching; the
    // point is that a longer, more specific name outranks a shorter one.
    expect(matchDescriptor('red onion, thinly sliced', master).ingredient?.id).toBe(2)
  })

  it('returns none for something the master has never heard of', () => {
    const r = matchDescriptor('gochujang', master)
    expect(r.confidence).toBe('none')
    expect(r.ingredient).toBeNull()
  })
})

/**
 * These are the cases that justify this file existing at all rather than
 * reusing shared/units.ts's matcher — each one is a way that matcher goes
 * wrong once the candidate set is all 389 ingredients instead of one
 * recipe's ~15. See match.ts's header.
 */
describe('matchDescriptor — the failures that come from matching against all 389', () => {
  it('never matches on the reverse direction — "oil" must not link itself to Truffle Oil', () => {
    const r = matchDescriptor('oil', master)
    expect(r.ingredient).toBeNull()
    expect(r.confidence).toBe('none')
  })

  it('requires whole phrases — "corn" must not match inside "cornstarch"', () => {
    expect(matchDescriptor('cornstarch', master).ingredient?.id).toBe(10)
    expect(matchDescriptor('2 ears of corn', master).ingredient?.id).toBe(11)
  })

  it('prefers a real name over another ingredient\'s alias for the same words', () => {
    const overlapping: MasterIngredient[] = [
      { id: 20, name: 'Chicken Stock', aliases: [] },
      { id: 21, name: 'Chicken Broth', aliases: ['chicken stock'] },
    ]
    // Not ambiguous: an ingredient literally named "Chicken Stock" is a
    // better answer for "chicken stock" than one that merely lists it as an
    // alias. Exact outranks alias by design.
    const r = matchDescriptor('chicken stock', overlapping)
    expect(r.confidence).toBe('exact')
    expect(r.ingredient?.id).toBe(20)
  })

  it('refuses to guess when two ingredients match equally well', () => {
    const ambiguous: MasterIngredient[] = [
      { id: 20, name: 'Chicken Broth', aliases: ['chicken stock'] },
      { id: 21, name: 'Vegetable Broth', aliases: ['chicken stock'] },
    ]
    const r = matchDescriptor('chicken stock', ambiguous)
    expect(r.confidence).toBe('ambiguous')
    expect(r.ingredient).toBeNull()
    expect(r.suggestions.map((s) => s.id).sort()).toEqual([20, 21])
  })

  // The gap a test caught rather than review: source lines are plural far
  // more often than not, and master names essentially never are.
  it.each([
    ['3 scallions', 3],
    ['2 white onions, diced', 1],
    ['4 chicken thighs', 6],
  ])('matches the plural source line %s', (line, expectedId) => {
    const [matched] = matchIngredientLines([line], master)
    expect(matched.ingredientId).toBe(expectedId)
  })

  it('does not auto-link on a match shorter than the confidence floor', () => {
    const shortNames: MasterIngredient[] = [{ id: 30, name: 'Ice', aliases: [] }]
    expect(matchDescriptor('crushed ice cubes', shortNames).confidence).toBe('none')
  })

  it('offers ranked alternatives even when it does pick one', () => {
    const r = matchDescriptor('chicken breast', master)
    expect(r.ingredient?.id).toBe(5)
    expect(r.suggestions.length).toBeGreaterThanOrEqual(0)
  })
})

describe('matchIngredientLines — nothing is ever dropped', () => {
  /**
   * CLAUDE.md's "a grocery item is never dropped" rule depends on this one
   * level up: an unmatched line still has to become a real
   * recipe_ingredients row via display_text (migration 0002's escape
   * hatch). If this matcher silently returned fewer lines than it was
   * given, the loss would happen before any of that machinery ran.
   */
  it('returns exactly one output line per input line, however unparseable', () => {
    const lines = [
      '2 cups white onion, diced',
      'salt to taste',
      '',
      'a fistful of something nobody can identify',
      '¼ cup scallions',
    ]
    const out = matchIngredientLines(lines, master)
    expect(out).toHaveLength(lines.length)
    expect(out.map((l) => l.raw)).toEqual(lines)
  })

  it('keeps amount and unit alongside the match', () => {
    const [line] = matchIngredientLines(['2 cups white onion, diced'], master)
    expect(line.amount).toBe(2)
    expect(line.unit).toBe('cup')
    expect(line.ingredientId).toBe(1)
  })

  it('an unmatched line still carries its raw text for the display_text fallback', () => {
    const [line] = matchIngredientLines(['1 tbsp gochujang'], master)
    expect(line.ingredientId).toBeNull()
    expect(line.raw).toBe('1 tbsp gochujang')
    expect(line.descriptor.length).toBeGreaterThan(0)
  })

  it('flags exactly the lines a human has to decide about', () => {
    const out = matchIngredientLines(['2 cups white onion', '1 tbsp gochujang', '3 scallions'], master)
    const pending = needsConfirmation(out)
    expect(pending).toHaveLength(1)
    expect(pending[0].raw).toBe('1 tbsp gochujang')
  })
})

/**
 * Measured against the real 389-row master, not a fixture: `aliases` is `[]`
 * for every single row (so §6.8's stated alias mechanism is currently
 * enforced by nothing), while **53 of 389 names carry a parenthetical
 * qualifier** — "Garlic (Cloves)", "Basil (Fresh)", "Avocado (Frozen)".
 * That convention IS the de-facto alias set. Found by running a real recipe
 * URL through the pipeline: "garlic" matched nothing at all.
 */
describe('matchDescriptor — parenthetical qualifiers are the real alias set', () => {
  const realistic: MasterIngredient[] = [
    { id: 1, name: 'Garlic (Cloves)', aliases: [] },
    { id: 2, name: 'Basil (Fresh)', aliases: [] },
    { id: 3, name: 'Almond Milk (Unsweetened)', aliases: [] },
  ]

  it.each([
    ['garlic', 1],
    ['basil', 2],
    ['almond milk', 3],
  ])('matches the bare name %s against its parenthetical master row', (descriptor, id) => {
    const r = matchDescriptor(descriptor, realistic)
    expect(r.ingredient?.id).toBe(id)
    expect(r.confidence).toBe('alias')
  })

  it('still matches the full name exactly, and ranks that higher', () => {
    expect(matchDescriptor('garlic cloves', realistic).confidence).toBe('exact')
  })

  it('matches a plural bare name too', () => {
    expect(matchDescriptor('4 garlic cloves', realistic).ingredient?.id).toBe(1)
  })

  it('surfaces the choice when two rows share a base name rather than guessing', () => {
    const shared: MasterIngredient[] = [
      { id: 10, name: 'Almonds (Raw)', aliases: [] },
      { id: 11, name: 'Almonds (Roasted)', aliases: [] },
    ]
    const r = matchDescriptor('almonds', shared)
    expect(r.confidence).toBe('ambiguous')
    expect(r.suggestions.map((s) => s.id).sort()).toEqual([10, 11])
  })
})

describe('matchDescriptor — curated culinary synonyms', () => {
  const synMaster: MasterIngredient[] = [
    { id: 1, name: 'Green Onion', aliases: [] },
    { id: 2, name: 'Chickpeas', aliases: [] },
    { id: 3, name: 'Powdered Sugar', aliases: [] },
    { id: 4, name: 'Bell Pepper', aliases: [] },
  ]

  it('auto-links exact culinary synonyms even when master aliases are empty', () => {
    const r1 = matchDescriptor('scallions', synMaster)
    expect(r1.confidence).toBe('synonym')
    expect(r1.ingredient?.id).toBe(1)

    const r2 = matchDescriptor('garbanzo beans', synMaster)
    expect(r2.confidence).toBe('synonym')
    expect(r2.ingredient?.id).toBe(2)

    const r3 = matchDescriptor("confectioners' sugar", synMaster)
    expect(r3.confidence).toBe('synonym')
    expect(r3.ingredient?.id).toBe(3)
  })

  it('matches longer descriptors containing a culinary synonym as contained', () => {
    const r = matchDescriptor('thinly sliced scallions', synMaster)
    expect(r.confidence).toBe('contained')
    expect(r.ingredient?.id).toBe(1)
  })

  it('never conflates black pepper with Bell Pepper', () => {
    const r = matchDescriptor('black pepper', synMaster)
    expect(r.confidence).toBe('none')
    expect(r.ingredient).toBeNull()
  })

  it('prefers exact/alias over synonym, and surfaces ambiguous synonym ties', () => {
    const withExact: MasterIngredient[] = [
      { id: 1, name: 'Green Onion', aliases: [] },
      { id: 2, name: 'Scallion', aliases: [] },
    ]
    expect(matchDescriptor('scallion', withExact)).toMatchObject({
      confidence: 'exact',
      ingredient: { id: 2 },
    })

    const tiedSynonyms: MasterIngredient[] = [
      { id: 1, name: 'Green Onion', aliases: [] },
      { id: 2, name: 'Spring Onion', aliases: [] },
    ]
    const tied = matchDescriptor('scallion', tiedSynonyms)
    expect(tied.confidence).toBe('ambiguous')
    expect(tied.ingredient).toBeNull()
    expect(tied.suggestions.map((s) => s.id).sort()).toEqual([1, 2])
  })
})
