import { describe, expect, it } from 'vitest'
import { buildVagueGroupsForTest, classifyPair, getDuplicateIngredients } from './duplicates'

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

describe('classifyPair — synonyms, bounded typos, and precision guards', () => {
  it('detects spelling variants via bounded Damerau-Levenshtein', () => {
    expect(classifyPair('Greek Yogurt', 'Greek Yoghurt')).toBe('typo')
    expect(classifyPair('Monterey Jack', 'Monterrey Jack')).toBe('typo')
    expect(classifyPair('Avocado', 'Avacado')).toBe('typo')
  })

  it('detects curated culinary synonyms', () => {
    expect(classifyPair('Green Onion', 'Scallion')).toBe('synonym')
    expect(classifyPair('Chickpeas', 'Garbanzo Beans')).toBe('synonym')
    expect(classifyPair('Annatto Powder (Bija)', 'Powdered Annatto')).toBe('synonym')
    expect(classifyPair('Black Vinegar', 'Chinkiang')).toBe('synonym')
  })

  it.each([
    ['Cilantro', 'Culantro (Recao)'],
    ['Rice Vinegar', 'White Vinegar'],
    ['Black Pepper', 'Bell Pepper'],
    ['Red Onion', 'Green Onion'],
    ['Chicken Breast', 'Chicken Thigh'],
    ['Heavy Cream', 'Sour Cream'],
  ])('never falsely pairs %s with %s', (a, b) => {
    expect(classifyPair(a, b)).toBeNull()
  })

  it('does not let a name made only of weak words match everything', () => {
    expect(classifyPair('Fresh', 'Organic')).toBeNull()
  })
})

/**
 * The vague tier, pinned against the real table it was designed from.
 *
 * The discriminator is USAGE, not wording: "Milk"/"Coconut Milk" and
 * "Flour"/"All Purpose Flour" are the same shape and nothing in the words
 * tells them apart. Every pair below was checked against the real 486-row
 * ingredients table, so these are observations, not hypotheticals.
 */
const ing = (id: number, name: string, usage_count: number) => ({
  id,
  name,
  ingredient_type: null,
  default_store: null,
  never_purchase: 0,
  usage_count,
})

function vagueFor(rows: ReturnType<typeof ing>[], name: string) {
  return buildVagueGroupsForTest(rows).find((g) => g.ingredient.name === name)
}

describe('vague ingredients — the stragglers, not the real generics', () => {
  it('surfaces a straggler used less than its specific sibling', () => {
    const rows = [ing(1, 'Flour', 2), ing(2, 'All Purpose Flour', 16), ing(3, 'Bread Flour', 3)]
    const g = vagueFor(rows, 'Flour')!
    expect(g.candidates.map((c) => c.name)).toEqual(['All Purpose Flour', 'Bread Flour'])
    // Most-used first: the likeliest answer and the bigger set of links.
    expect(g.candidates[0].usageCount).toBe(16)
  })

  it('leaves a real generic alone when it is used MORE than the specific', () => {
    // The whole point of the rule. Identical shape to Flour above.
    expect(vagueFor([ing(1, 'Milk', 11), ing(2, 'Coconut Milk', 5)], 'Milk')).toBeUndefined()
    expect(vagueFor([ing(1, 'Bacon', 7), ing(2, 'Turkey Bacon', 4)], 'Bacon')).toBeUndefined()
    expect(vagueFor([ing(1, 'Soy Sauce', 56), ing(2, 'Dark Soy Sauce', 6)], 'Soy Sauce')).toBeUndefined()
    expect(vagueFor([ing(1, 'Potato', 10), ing(2, 'Sweet Potato', 6)], 'Potato')).toBeUndefined()
    expect(vagueFor([ing(1, 'Jalapeño', 10), ing(2, 'Pickled Jalapeño', 4)], 'Jalapeño')).toBeUndefined()
  })

  it('surfaces an unused catch-all against every specific sibling', () => {
    const rows = [ing(1, 'Wings', 0), ing(2, 'Chicken Wings', 2)]
    expect(vagueFor(rows, 'Wings')!.candidates.map((c) => c.name)).toEqual(['Chicken Wings'])
  })

  it('catches the in-app duplicate, which is the case that prompted this', () => {
    // Someone typed "White Vinegar" when "Distilled White Vinegar" existed.
    const rows = [ing(1, 'White Vinegar', 1), ing(2, 'Distilled White Vinegar', 2)]
    expect(vagueFor(rows, 'White Vinegar')!.candidates.map((c) => c.name)).toEqual(['Distilled White Vinegar'])
  })

  it('requires the head noun to match', () => {
    // Shares a word, different thing. Would be noise at any usage ratio.
    expect(vagueFor([ing(1, 'Avocado', 1), ing(2, 'Avocado Oil', 13)], 'Avocado')).toBeUndefined()
    expect(vagueFor([ing(1, 'Banana', 1), ing(2, 'Banana Chips', 9)], 'Banana')).toBeUndefined()
  })

  it('ignores a longer name that merely ends in the same noun', () => {
    // Real row. Shares the head "honey" and adds five words.
    const rows = [ing(1, 'Honey', 0), ing(2, 'Nature Valley Granola Bars (Oats & Honey)', 3)]
    expect(vagueFor(rows, 'Honey')).toBeUndefined()
  })

  it('does not claim the survivors are duplicates', () => {
    // "Salami"/"Dominican Salami" passes the rule and is a real
    // distinction — the one recipe using plain Salami is an Italian
    // sandwich. It is surfaced for review, which is what the tier is for,
    // and the UI says so rather than asserting a duplicate.
    const rows = [ing(1, 'Salami', 1), ing(2, 'Dominican Salami', 1)]
    expect(vagueFor(rows, 'Salami')).toBeDefined()
  })

  it('filters out candidates that have been dismissed', () => {
    const rows = [ing(1, 'Flour', 2), ing(2, 'All Purpose Flour', 16), ing(3, 'Bread Flour', 3)]
    const isDismissed = (a: number, b: number) => (a === 1 && b === 2) || (a === 2 && b === 1)
    const groups = buildVagueGroupsForTest(rows, isDismissed)
    const g = groups.find((grp) => grp.ingredient.name === 'Flour')!
    expect(g.candidates.map((c) => c.name)).toEqual(['Bread Flour'])
  })
})

describe('getDuplicateIngredients — end-to-end dismissals & counts', () => {
  it('surfaces synonym and typo pairs and filters out dismissed pairs', async () => {
    const rows = [
      ing(1, 'Green Onion', 10),
      ing(2, 'Scallion', 1),
      ing(3, 'Greek Yogurt', 8),
      ing(4, 'Greek Yoghurt', 1),
      ing(5, 'Cilantro', 15),
      ing(6, 'Culantro (Recao)', 3),
    ]
    const dismissals = [{ ingredient_a_id: 3, ingredient_b_id: 4 }]
    const db = {
      prepare: (sql: string) => ({
        all: async () => ({
          results: sql.includes('ingredient_duplicate_dismissals') ? dismissals : rows,
        }),
      }),
    } as unknown as D1Database

    const res = await getDuplicateIngredients(db)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      totals: { pairs: number; identical: number; synonym: number; typo: number; vague: number }
      pairs: Array<{ kind: string; a: { name: string }; b: { name: string } }>
    }
    expect(body.totals).toEqual({ pairs: 1, identical: 0, synonym: 1, typo: 0, vague: 0 })
    expect(body.pairs).toHaveLength(1)
    expect(body.pairs[0].kind).toBe('synonym')
    expect(body.pairs[0].a.name).toBe('Green Onion')
    expect(body.pairs[0].b.name).toBe('Scallion')
  })

  it('matches brute-force classifyPair identically and stays fast on 500+ ingredients', async () => {
    const curated = [
      'Scallions',
      'Scallion',
      'Olive Oil',
      'Extra Virgin Olive Oil',
      'Green Onion',
      'Spring Onion',
      'Greek Yogurt',
      'Greek Yoghurt',
      'Monterey Jack',
      'Monterrey Jack',
      'Avocado',
      'Avacado',
      'Bread Crumbs',
      'Breadcrumbs',
      'Annatto Powder (Bija)',
      'Powdered Annatto',
      'Black Vinegar',
      'Chinkiang',
      'Distilled White Vinegar',
      'White Vinegar',
      'Rice Vinegar',
      'Cilantro',
      'Culantro (Recao)',
      'Tomato (Big)',
      'Tomato (Roma)',
      'Tomato (Cherry)',
      'Chicken Breast',
      'Chicken Thigh',
      'Black Pepper',
      'Bell Pepper',
      'Flour',
      'All Purpose Flour',
    ]
    const rows = curated.map((name, idx) => ing(idx + 1, name, idx % 5))
    // Pad out to 520 realistic distinct ingredient names to mirror production scale
    const adjectives = ['Smoked', 'Organic', 'Roasted', 'Diced', 'Whole', 'Dried', 'Sweet', 'Spicy', 'Wild', 'Aged']
    const bases = ['Artichoke', 'Asparagus', 'Barley', 'Buckwheat', 'Cardamom', 'Cashew', 'Chestnut', 'Endive', 'Fennel', 'Hazelnut', 'Jackfruit', 'Kohlrabi', 'Kumquat', 'Leek', 'Lentil', 'Lychee', 'Marjoram', 'Millet', 'Nectarine', 'Okra', 'Papaya', 'Parsnip', 'Persimmon', 'Pistachio', 'Pomegranate', 'Quince', 'Radicchio', 'Rhubarb', 'Saffron', 'Salsify', 'Sorghum', 'Tamarind', 'Tarragon', 'Tomatillo', 'Turnip', 'Watercress', 'Yam', 'Zest', 'Bulgur', 'Couscous', 'Edamame', 'Farro', 'Freekeh', 'Jicama', 'Kefir', 'Kimchi', 'Miso', 'Nori', 'Polenta']
    let nextId = rows.length + 1
    for (let i = 0; rows.length < 520; i++) {
      const name = `${adjectives[i % adjectives.length]} ${bases[Math.floor(i / adjectives.length) % bases.length]} ${Math.floor(i / (adjectives.length * bases.length)) || ''}`.trim()
      rows.push(ing(nextId++, name, i % 7))
    }

    // Compare indexed output against brute-force classifyPair over the curated subset
    const expectedKeys = new Set<string>()
    for (let i = 0; i < curated.length; i++) {
      for (let j = i + 1; j < curated.length; j++) {
        const k = classifyPair(curated[i], curated[j])
        if (k) expectedKeys.add(`${i + 1}:${j + 1}:${k}`)
      }
    }

    const dbCurated = {
      prepare: (sql: string) => ({
        all: async () => ({
          results: sql.includes('ingredient_duplicate_dismissals') ? [] : rows.slice(0, curated.length),
        }),
      }),
    } as unknown as D1Database
    const resCurated = await getDuplicateIngredients(dbCurated)
    const bodyCurated = (await resCurated.json()) as {
      pairs: Array<{ kind: string; a: { ingredientId: number }; b: { ingredientId: number } }>
    }
    const actualKeys = new Set(
      bodyCurated.pairs.map((p) => {
        const lo = Math.min(p.a.ingredientId, p.b.ingredientId)
        const hi = Math.max(p.a.ingredientId, p.b.ingredientId)
        return `${lo}:${hi}:${p.kind}`
      }),
    )
    expect(actualKeys).toEqual(expectedKeys)

    // Performance check on 520 rows
    const db520 = {
      prepare: (sql: string) => ({
        all: async () => ({
          results: sql.includes('ingredient_duplicate_dismissals') ? [] : rows,
        }),
      }),
    } as unknown as D1Database
    const t0 = performance.now()
    const res520 = await getDuplicateIngredients(db520)
    const elapsedMs = performance.now() - t0
    expect(res520.status).toBe(200)
    expect(elapsedMs).toBeLessThan(100)
  })
})
