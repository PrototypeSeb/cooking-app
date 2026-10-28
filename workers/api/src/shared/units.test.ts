import { describe, expect, it } from 'vitest'
import { matchDescriptorToIngredient, parseIngredientLine } from './units'

describe('parseIngredientLine', () => {
  it('parses a plain integer amount with a canonical unit', () => {
    expect(parseIngredientLine('2 tablespoons fresh lime juice')).toEqual({
      amount: 2,
      unit: 'tbsp',
      descriptor: 'fresh lime juice',
      prepNote: null,
    })
  })

  it('parses a unicode fraction', () => {
    expect(parseIngredientLine('¼ cup dashi')).toEqual({
      amount: 0.25,
      unit: 'cup',
      descriptor: 'dashi',
      prepNote: null,
    })
  })

  it('parses a mixed unicode fraction', () => {
    expect(parseIngredientLine('1½ teaspoons dried Dominican oregano')).toEqual({
      amount: 1.5,
      unit: 'tsp',
      descriptor: 'dried Dominican oregano',
      prepNote: null,
    })
  })

  it('parses a simple ascii fraction with a whole-number prefix', () => {
    const result = parseIngredientLine('1 1/4 cups warm water')
    expect(result.amount).toBeCloseTo(1.25)
    expect(result.unit).toBe('cup')
    expect(result.descriptor).toBe('warm water')
  })

  it('strips parenthetical metric conversions rather than parsing them', () => {
    // "bone-in, skinless" are both pre-modifiers of "chicken" — the comma
    // between them is not a descriptor/prep-note boundary. See
    // `splitDescriptorAndPrepNote`'s doc comment.
    expect(parseIngredientLine('2 pounds (907 g) bone-in, skinless chicken (legs and thighs)')).toEqual({
      amount: 2,
      unit: 'lb',
      descriptor: 'bone-in, skinless chicken',
      prepNote: null,
    })
  })

  it('treats a range as unparseable rather than guessing a value', () => {
    const result = parseIngredientLine('10-12 servings')
    expect(result.amount).toBeNull()
    expect(result.descriptor).toBe('servings')
  })

  it('leaves amount null and keeps full text when there is no leading number', () => {
    expect(parseIngredientLine('Kosher salt and pepper to taste')).toEqual({
      amount: null,
      unit: null,
      descriptor: 'Kosher salt and pepper to taste',
      prepNote: null,
    })
  })

  it('does not consume a unit word if nothing would be left as descriptor', () => {
    // Guard case: a bare "2 Cups" line has no ingredient name to lose.
    expect(parseIngredientLine('2 Cups')).toEqual({
      amount: 2,
      unit: null,
      descriptor: 'Cups',
      prepNote: null,
    })
  })

  it('passes through a freeform unit not in the canonical §5.3 list', () => {
    expect(parseIngredientLine('2 quarts chicken stock')).toEqual({
      amount: 2,
      unit: 'quart',
      descriptor: 'chicken stock',
      prepNote: null,
    })
  })

  it('infers amount 1 for unit-first "Pinch of X" phrasing', () => {
    expect(parseIngredientLine('Pinch of kosher salt')).toEqual({
      amount: 1,
      unit: 'pinch',
      descriptor: 'kosher salt',
      prepNote: null,
    })
  })

  it('splits a trailing prep note on the first comma', () => {
    expect(parseIngredientLine('1 large yellow onion, chopped')).toEqual({
      amount: 1,
      unit: null,
      descriptor: 'large yellow onion',
      prepNote: 'chopped',
    })
  })

  /**
   * Real bug, found live on a real import (docs/PROGRESS.md). A period
   * directly after an abbreviated unit ("tsp.", "lb.") was left as an
   * orphaned leading character on the descriptor — ". ground coriander".
   * Root cause: `\b` never matches between a period and a following
   * space, so the old regex silently failed to consume the period at all.
   */
  it('consumes the trailing period on an abbreviated unit, not leaving it on the descriptor', () => {
    expect(parseIngredientLine('2 tsp. ground coriander')).toEqual({
      amount: 2,
      unit: 'tsp',
      descriptor: 'ground coriander',
      prepNote: null,
    })
  })

  it('does not misparse a leading meat-qualifier comma into a garbage descriptor when the unit is abbreviated', () => {
    // Regression: this used to produce descriptor "skinless" (a real,
    // grocery-list-shaped fragment) with "boneless chicken breasts" — the
    // actual ingredient — buried in prepNote and never matched against
    // anything. See `splitDescriptorAndPrepNote`'s doc comment.
    expect(parseIngredientLine('2 lb. skinless, boneless chicken breasts')).toEqual({
      amount: 2,
      unit: 'lb',
      descriptor: 'skinless, boneless chicken breasts',
      prepNote: null,
    })
  })

  /**
   * Live-confirmed grocery-list bug (design-critique 2026-08-09,
   * `.impeccable/critique/`): "boneless" alone reached a real shopping
   * list as an item name. These four lines are verbatim from the real
   * cookbook library (`data/notion-export/`) — not synthetic — covering
   * every phrasing actually present: with/without a parenthetical metric
   * conversion, and every trailing prep-note shape seen.
   */
  it('keeps leading meat-qualifier clauses in the descriptor across real library phrasings', () => {
    expect(parseIngredientLine('3/4 lb. boneless, skinless uncooked chicken breast, cut in 2-inch cubes')).toEqual({
      amount: 0.75,
      unit: 'lb',
      descriptor: 'boneless, skinless uncooked chicken breast',
      prepNote: 'cut in 2-inch cubes',
    })
    expect(parseIngredientLine('8 ounces (225 g) boneless, skinless chicken thighs, cut into bite-sized pieces')).toEqual({
      amount: 8,
      unit: 'oz',
      descriptor: 'boneless, skinless chicken thighs',
      prepNote: 'cut into bite-sized pieces',
    })
    expect(parseIngredientLine('1½ pounds (680 g) boneless, skinless chicken thighs, cut into 1-inch pieces')).toEqual({
      amount: 1.5,
      unit: 'lb',
      descriptor: 'boneless, skinless chicken thighs',
      prepNote: 'cut into 1-inch pieces',
    })
    expect(parseIngredientLine('12 ounces (340 g) boneless, skinless chicken thighs, thinly sliced')).toEqual({
      amount: 12,
      unit: 'oz',
      descriptor: 'boneless, skinless chicken thighs',
      prepNote: 'thinly sliced',
    })
  })

  it('does not extend the descriptor past a segment that is not a bare meat qualifier (no regression)', () => {
    // "large apple" isn't a qualifier word, so this must split on the
    // first comma exactly as before — three trailing prep clauses, not
    // folded into the descriptor.
    expect(parseIngredientLine('1 large apple, peeled, cored, chopped')).toEqual({
      amount: 1,
      unit: null,
      descriptor: 'large apple',
      prepNote: 'peeled, cored, chopped',
    })
  })

  it('recognizes "c." as cup — also observed directly in a real import', () => {
    expect(parseIngredientLine('2½ c. tomato puree')).toEqual({
      amount: 2.5,
      unit: 'cup',
      descriptor: 'tomato puree',
      prepNote: null,
    })
  })

  it('still handles an unabbreviated unit with no trailing period, unchanged', () => {
    expect(parseIngredientLine('2 tsp ground coriander')).toEqual({
      amount: 2,
      unit: 'tsp',
      descriptor: 'ground coriander',
      prepNote: null,
    })
  })

  it('recognizes fl oz, fl. oz., and fluid ounces as fl_oz (§3.2.4)', () => {
    expect(parseIngredientLine('48 fl oz tomato juice')).toEqual({
      amount: 48,
      unit: 'fl_oz',
      descriptor: 'tomato juice',
      prepNote: null,
    })
    expect(parseIngredientLine('8 fl. oz. coconut milk')).toEqual({
      amount: 8,
      unit: 'fl_oz',
      descriptor: 'coconut milk',
      prepNote: null,
    })
    expect(parseIngredientLine('12 fluid ounces chicken broth')).toEqual({
      amount: 12,
      unit: 'fl_oz',
      descriptor: 'chicken broth',
      prepNote: null,
    })
  })
})

/**
 * Vocabulary expanded in response to a real complaint: "Ginger"/"Lemon"
 * rendering as several near-identical grocery rows was traced to real
 * recipe lines having no recognized unit at all (e.g. "1 knob ginger"),
 * landing in the same bucket as a genuinely unparseable line. More
 * recognized count-nouns means fewer lines land there in the first place.
 */
describe('parseIngredientLine — expanded count-noun vocabulary', () => {
  it.each([
    ['1 knob ginger, peeled', 'knob', 'ginger'],
    ['2 heads garlic', 'head', 'garlic'],
    ['3 stalks celery, chopped', 'stalk', 'celery'],
    ['2 ribs celery', 'rib', 'celery'],
    ['2 ears corn, husked', 'ear', 'corn'],
    ['4 slices bacon', 'slice', 'bacon'],
    ['2 sheets nori', 'sheet', 'nori'],
    ['1 envelope active dry yeast', 'envelope', 'active dry yeast'],
    ['1 packet taco seasoning', 'packet', 'taco seasoning'],
    ['1 jar salsa', 'jar', 'salsa'],
    ['1 bottle beer', 'bottle', 'beer'],
    ['1 bag frozen peas', 'bag', 'frozen peas'],
    ['1 box pasta', 'box', 'pasta'],
    ['2 strips bacon', 'strip', 'bacon'],
    ['2 salmon fillets', null, 'salmon fillets'], // "salmon" leads, not "fillets" — unaffected, see below
    ['2 fillets salmon', 'fillet', 'salmon'],
    ['4 links sausage', 'link', 'sausage'],
    ['2 wedges lime', 'wedge', 'lime'],
  ])('parses %s', (line, expectedUnit, expectedDescriptor) => {
    const result = parseIngredientLine(line)
    expect(result.unit).toBe(expectedUnit)
    expect(result.descriptor).toBe(expectedDescriptor)
  })

  // "of" is common with these count-nouns specifically ("2 ears OF corn")
  // in a way it rarely was with tsp/cup/lb — left unstripped it sticks to
  // the front of the descriptor exactly like the orphaned "." bug above.
  it.each([
    ['2 ears of corn', 'ear', 'corn'],
    ['3 sprigs of thyme', 'sprig', 'thyme'],
    ['4 slices of bacon', 'slice', 'bacon'],
    ['2 cups of sugar', 'cup', 'sugar'],
  ])('strips a leading "of" after the unit: %s', (line, expectedUnit, expectedDescriptor) => {
    const result = parseIngredientLine(line)
    expect(result.unit).toBe(expectedUnit)
    expect(result.descriptor).toBe(expectedDescriptor)
  })

  /**
   * Found while adding "rib"/"ribs" and checked against every unit, not
   * just the new ones: a comma directly after the unit-word means the
   * "unit" was actually the whole ingredient and what follows is a prep
   * note, not more of the name. Without this guard, "2 ribs, cut into
   * pieces" parsed to unit="rib", descriptor="" (the ingredient itself
   * silently disappearing) — caught before it ever shipped.
   */
  it('does not consume a unit word when a comma immediately follows it, which would empty the descriptor', () => {
    expect(parseIngredientLine('2 ribs, cut into individual pieces')).toEqual({
      amount: 2,
      unit: null,
      descriptor: 'ribs',
      prepNote: 'cut into individual pieces',
    })
  })

  it('the same comma guard protects a pre-existing unit too', () => {
    expect(parseIngredientLine('2 cups, packed')).toEqual({
      amount: 2,
      unit: null,
      descriptor: 'cups',
      prepNote: 'packed',
    })
  })

  /**
   * Deliberately NOT added — checked against the real master first
   * (docs/PROGRESS.md): "Stick Butter" and "Block Cream Cheese" are real
   * ingredient names with the unit-word baked directly in. Recognizing
   * "stick"/"block" as units would break their currently-perfect exact
   * match by stripping the very word the match depends on. Pinned here so
   * a future edit doesn't reintroduce them without re-deriving this.
   */
  it.each([
    ['1 stick butter', null, 'stick butter'],
    ['1 block cream cheese, softened', null, 'block cream cheese'],
  ])('leaves %s alone — "stick"/"block" are deliberately not units', (line, expectedUnit, expectedDescriptor) => {
    const result = parseIngredientLine(line)
    expect(result.unit).toBe(expectedUnit)
    expect(result.descriptor).toBe(expectedDescriptor)
  })
})

describe('matchDescriptorToIngredient', () => {
  const candidates = [
    { id: 1, name: 'Onion' },
    { id: 2, name: 'Red Onion' },
    { id: 3, name: 'Garlic' },
    { id: 4, name: 'Chicken Thigh' },
  ]

  it('matches the most specific candidate', () => {
    expect(matchDescriptorToIngredient('red onion, sliced', candidates)).toEqual({ id: 2, name: 'Red Onion' })
  })

  it('matches a plain candidate when no more specific one applies', () => {
    expect(matchDescriptorToIngredient('large yellow onion', candidates)).toEqual({ id: 1, name: 'Onion' })
  })

  it('matches across pluralization', () => {
    expect(matchDescriptorToIngredient('cloves garlic', candidates)).toEqual({ id: 3, name: 'Garlic' })
  })

  it('returns null when nothing matches', () => {
    expect(matchDescriptorToIngredient('dashi', candidates)).toBeNull()
  })

  it('returns null for an empty descriptor', () => {
    expect(matchDescriptorToIngredient('', candidates)).toBeNull()
  })

  /**
   * Live-confirmed Recipe Detail duplicate (design-critique 2026-08-09,
   * `.impeccable/critique/`): "panko bread crumbs" (real recipe phrasing,
   * Japanese Katsu) never matched "Panko Breadcrumbs" (the master's
   * naming convention), so the line fell through to an unmatched
   * display-text row while a separate bare "Panko Breadcrumbs" row was
   * also appended — the same real ingredient rendered twice.
   */
  it('matches across a compound-word split that the primary checks miss', () => {
    const withPanko = [...candidates, { id: 5, name: 'Panko Breadcrumbs' }]
    expect(matchDescriptorToIngredient('panko bread crumbs', withPanko)).toEqual({ id: 5, name: 'Panko Breadcrumbs' })
  })

  it('the compound-word fallback never wins over an already-matching candidate', () => {
    // Sanity check: the fallback only rescues descriptors the primary
    // checks reject outright — it must not change the winner when a
    // normal match already succeeds.
    expect(matchDescriptorToIngredient('red onion, sliced', candidates)).toEqual({ id: 2, name: 'Red Onion' })
  })

  /**
   * Ingredient duplication fix (2026-08-20): live-confirmed on Hiyayakko —
   * a "silken tofu" bullet never matched "Soft/Silken Tofu" because the
   * leading qualifier broke every substring/compound-word check, so both
   * a bare display-text row AND a separate unlinked "Soft/Silken Tofu"
   * row ended up on the recipe.
   */
  it('matches through a leading size/state qualifier the descriptor never repeats', () => {
    const withTofu = [...candidates, { id: 6, name: 'Soft/Silken Tofu' }]
    expect(matchDescriptorToIngredient('one block silken tofu, drained', withTofu)).toEqual({ id: 6, name: 'Soft/Silken Tofu' })
  })

  it('the qualifier fallback does not merge genuinely different candidates that share no real word', () => {
    // "medium" is a skipped qualifier, but "yellow" is not — this must
    // stay unmatched rather than being pulled onto "Red Onion".
    const onionsOnly = [{ id: 2, name: 'Red Onion' }]
    expect(matchDescriptorToIngredient('medium yellow onion', onionsOnly)).toBeNull()
  })

  /** Live-confirmed on Kimchi and Spam Fried Rice: "scallions" (garnish)
   * never matched a "Green Onion" candidate — different words for the
   * same real ingredient, not a phrasing/whitespace difference. */
  it('matches a curated kitchen synonym when nothing else applies', () => {
    const withGreenOnion = [...candidates, { id: 7, name: 'Green Onion' }]
    expect(matchDescriptorToIngredient('thinly sliced scallions', withGreenOnion)).toEqual({ id: 7, name: 'Green Onion' })
  })

  it('the synonym fallback never wins over a real match', () => {
    const withGreenOnion = [{ id: 7, name: 'Green Onion' }, { id: 8, name: 'Scallion' }]
    expect(matchDescriptorToIngredient('2 scallions, sliced', withGreenOnion)).toEqual({ id: 8, name: 'Scallion' })
  })
})
