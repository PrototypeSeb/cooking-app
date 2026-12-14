import { describe, expect, it } from 'vitest'
import {
  buildGroceryLines,
  buildMealDrivenLines,
  buildStapleLines,
  reconcileGroceryItems,
  type ExistingGroceryItem,
  type GenerateInput,
  type GeneratedLine,
  type IngredientMeta,
  type RecipeIngredientRow,
} from './generate'

const meta = (over: Partial<IngredientMeta> & { id: number }): IngredientMeta => ({
  defaultStore: 'Food Lion',
  groceryLocation: ['Produce'],
  sourcingType: null,
  ...over,
})

const baseInput = (over: Partial<GenerateInput>): GenerateInput => ({
  entries: [],
  recipeIngredientsByRecipe: new Map(),
  requiredComponentLinks: [],
  componentInStock: new Set(),
  ingredientMeta: new Map(),
  pantry: new Map(),
  neverPurchaseIngredients: new Set(),
  neverPurchaseTexts: new Set(),
  ...over,
})

describe('buildMealDrivenLines — step 1 (union of planned meals)', () => {
  it('includes every planned meal\'s ingredients', () => {
    const rows: RecipeIngredientRow[] = [
      { recipeId: 1, ingredientId: 10, displayText: null, amount: 2, unit: 'cup' },
    ]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: '2026-08-11' }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[10, meta({ id: 10 })]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ ingredientId: 10, amountTotal: 2, unit: 'cup', source: 'from_meal' })
    expect(lines[0].sources).toEqual([{ recipeId: 1, amount: 2, unit: 'cup', assignedDate: '2026-08-11' }])
  })

  it('never drops a display-text-only line (§5.3)', () => {
    const rows: RecipeIngredientRow[] = [
      { recipeId: 1, ingredientId: null, displayText: 'warm water', amount: 1, unit: 'cup' },
    ]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toEqual([expect.objectContaining({ ingredientId: null, displayName: 'warm water', amountTotal: 1, unit: 'cup' })])
  })
})

describe('buildMealDrivenLines — step 2 / D4 (required components not in stock)', () => {
  it('pulls in a required component\'s ingredients when it is not in stock', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: '2026-08-11' }],
      recipeIngredientsByRecipe: new Map([
        [1, []], // the meal itself has no direct ingredients in this test
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: 'cup' }]],
      ]),
      requiredComponentLinks: [{ recipeId: 1, componentRecipeId: 2 }],
      componentInStock: new Set(), // component 2 NOT in stock
      ingredientMeta: new Map([[20, meta({ id: 20 })]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toEqual([expect.objectContaining({ ingredientId: 20, amountTotal: 1, source: 'from_component' })])
    // Day chip carried through from the parent meal, per §6.5.1.
    expect(lines[0].sources[0].assignedDate).toBe('2026-08-11')
  })

  it('does NOT pull in a required component\'s ingredients when it is already in stock', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [1, []],
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: 'cup' }]],
      ]),
      requiredComponentLinks: [{ recipeId: 1, componentRecipeId: 2 }],
      componentInStock: new Set([2]), // component 2 IS in stock
    })
    expect(buildMealDrivenLines(input)).toEqual([])
  })

  it('does not pull in an unrequired (optional) component link', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [1, []],
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: 'cup' }]],
      ]),
      requiredComponentLinks: [], // no is_required=1 link recorded for this meal
    })
    expect(buildMealDrivenLines(input)).toEqual([])
  })
})

describe('buildMealDrivenLines — nested components', () => {
  // Zero rows in production hit this today. It is tested because the
  // single-pass walk this replaced made a sub-component's ingredients
  // permanently unreachable — not late, never fetched — and nothing in the
  // schema forbids the shape. A marinade factored out of a sauce would
  // have silently under-bought from the first rebuild.
  it('resolves a component required by a component', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: null }]],
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: null }]],
        [3, [{ recipeId: 3, ingredientId: 30, displayText: null, amount: 1, unit: null }]],
      ]),
      requiredComponentLinks: [
        { recipeId: 1, componentRecipeId: 2 }, // meal → component
        { recipeId: 2, componentRecipeId: 3 }, // component → sub-component
      ],
    })
    const ids = buildMealDrivenLines(input).map((l) => l.ingredientId).sort((a, b) => a! - b!)
    expect(ids).toEqual([10, 20, 30])
  })

  it('respects in-stock on a sub-component', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: null }]],
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: null }]],
        [3, [{ recipeId: 3, ingredientId: 30, displayText: null, amount: 1, unit: null }]],
      ]),
      requiredComponentLinks: [
        { recipeId: 1, componentRecipeId: 2 },
        { recipeId: 2, componentRecipeId: 3 },
      ],
      componentInStock: new Set([3]),
    })
    const ids = buildMealDrivenLines(input).map((l) => l.ingredientId).sort((a, b) => a! - b!)
    expect(ids).toEqual([10, 20])
  })

  it('terminates on a cycle rather than hanging the rebuild', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: null }]],
        [2, [{ recipeId: 2, ingredientId: 20, displayText: null, amount: 1, unit: null }]],
        [3, [{ recipeId: 3, ingredientId: 30, displayText: null, amount: 1, unit: null }]],
      ]),
      requiredComponentLinks: [
        { recipeId: 1, componentRecipeId: 2 },
        { recipeId: 2, componentRecipeId: 3 },
        { recipeId: 3, componentRecipeId: 2 }, // back-edge
      ],
    })
    const ids = buildMealDrivenLines(input).map((l) => l.ingredientId).sort((a, b) => a! - b!)
    expect(ids).toEqual([10, 20, 30])
  })

  it('still resolves a shared component exactly once (the Phase 3 500)', () => {
    const input = baseInput({
      entries: [
        { recipeId: 1, assignedDate: '2026-08-12' },
        { recipeId: 2, assignedDate: '2026-08-11' },
      ],
      recipeIngredientsByRecipe: new Map([
        [1, []],
        [2, []],
        [9, [{ recipeId: 9, ingredientId: 90, displayText: null, amount: 1, unit: 'cup' }]],
      ]),
      requiredComponentLinks: [
        { recipeId: 1, componentRecipeId: 9 },
        { recipeId: 2, componentRecipeId: 9 },
      ],
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toHaveLength(1)
    // One source row for recipe 9 — two would violate
    // grocery_item_sources' UNIQUE and 500 the whole rebuild.
    expect(lines[0].sources).toHaveLength(1)
    expect(lines[0].sources[0].assignedDate).toBe('2026-08-11') // earliest wins
  })
})

describe('buildMealDrivenLines — step 3 (pantry subtraction)', () => {
  // THIS TEST USED TO ASSERT `toEqual([])`, and that assertion is why the
  // bug behind it survived a year of daily use: a planned meal's
  // ingredient could vanish from the shopper's list with no trace, and the
  // suite called it correct. Reported 2026-09-14 as "a couple of items in
  // the shawarma chicken component that I didn't see on my list" — four of
  // that component's ingredients were in_stock from the un-audited Notion
  // import. Covered is now a partition, not a deletion.
  it('moves an in-stock ingredient to a pantry_covered line rather than dropping it', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      pantry: new Map([[10, { status: 'in_stock', manualOverride: false }]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ ingredientId: 10, source: 'from_meal', pantryCovered: true, amountTotal: 1, unit: 'cup' })
    // The attribution survives, or the shopper can't tell WHICH meal
    // wanted the thing they're being told they already have.
    expect(lines[0].sources).toEqual([{ recipeId: 1, amount: 1, unit: 'cup', assignedDate: null }])
  })

  it('keeps a covered line out of the to-buy line for the same ingredient', () => {
    // Two meals, one ingredient each, same ingredient — but the pantry
    // only covers it once it is in_stock, so this is the transition case:
    // covered and needed must never sum into one quantity.
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [
          1,
          [
            { recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' },
            { recipeId: 1, ingredientId: 11, displayText: null, amount: 3, unit: 'cup' },
          ],
        ],
      ]),
      pantry: new Map([[10, { status: 'in_stock', manualOverride: false }]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines.filter((l) => l.pantryCovered)).toHaveLength(1)
    expect(lines.find((l) => l.ingredientId === 11)).toMatchObject({ source: 'from_meal', pantryCovered: false, amountTotal: 3 })
  })

  it('still drops a never-purchase line silently, unlike a pantry-covered one', () => {
    // The asymmetry is deliberate — see isPantryExcluded's docblock. "We
    // never buy this" is a standing household decision; "we have it right
    // now" is an inference off a flag nobody audited.
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      neverPurchaseIngredients: new Set([10]),
    })
    expect(buildMealDrivenLines(input)).toEqual([])
  })

  it('covers a component ingredient too — the reported shawarma case', () => {
    const input = baseInput({
      entries: [{ recipeId: 72, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [72, [{ recipeId: 72, ingredientId: 1, displayText: null, amount: 1, unit: null }]],
        [
          204,
          [
            { recipeId: 204, ingredientId: 2, displayText: null, amount: 2, unit: 'lb' }, // chicken thigh — out
            { recipeId: 204, ingredientId: 3, displayText: null, amount: 1, unit: 'tsp' }, // turmeric — "in stock"
          ],
        ],
      ]),
      requiredComponentLinks: [{ recipeId: 72, componentRecipeId: 204 }],
      pantry: new Map([[3, { status: 'in_stock', manualOverride: false }]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines.find((l) => l.ingredientId === 2)).toMatchObject({ source: 'from_component', pantryCovered: false })
    expect(lines.find((l) => l.ingredientId === 3)).toMatchObject({ source: 'from_component', pantryCovered: true })
    // ...and the covered line still says the component asked for it.
    expect(lines.find((l) => l.ingredientId === 3)!.sources).toEqual([
      { recipeId: 204, amount: 1, unit: 'tsp', assignedDate: null },
    ])
  })

  it('keeps an in-stock ingredient when manual_override is set', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      pantry: new Map([[10, { status: 'in_stock', manualOverride: true }]]),
    })
    expect(buildMealDrivenLines(input)).toHaveLength(1)
  })

  it('keeps an out-of-stock ingredient', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      pantry: new Map([[10, { status: 'out_of_stock', manualOverride: false }]]),
    })
    expect(buildMealDrivenLines(input)).toHaveLength(1)
  })

  it('never excludes a display-text-only line — it has no pantry row to check', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: null, displayText: 'salt to taste', amount: null, unit: null }]]]),
    })
    expect(buildMealDrivenLines(input)).toHaveLength(1)
  })
})

describe('buildMealDrivenLines — step 7 (store/aisle resolution)', () => {
  it('resolves store and aisle from ingredient meta', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      ingredientMeta: new Map([[10, meta({ id: 10, defaultStore: 'GMart', groceryLocation: ['Asian Grocery Middle Aisles'] })]]),
    })
    expect(buildMealDrivenLines(input)[0]).toMatchObject({ store: 'GMart', aisle: 'Asian Grocery Middle Aisles' })
  })

  it('falls back to Other/Other for a display-text-only line with no ingredient meta', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: null, displayText: 'dashi', amount: 1, unit: 'cup' }]]]),
    })
    expect(buildMealDrivenLines(input)[0]).toMatchObject({ store: 'Other', aisle: 'Other' })
  })
})

describe('buildStapleLines — step 4 (collapsed staples section)', () => {
  it('includes an Auto-Trigger ingredient that is out_of_stock', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'Auto-Trigger' })]]),
      pantry: new Map([[10, { status: 'out_of_stock', manualOverride: false }]]),
    })
    expect(buildStapleLines(input)).toEqual([expect.objectContaining({ ingredientId: 10, source: 'staple', amountTotal: null })])
  })

  it('includes an Auto-Trigger ingredient that is low', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'Auto-Trigger' })]]),
      pantry: new Map([[10, { status: 'low', manualOverride: false }]]),
    })
    expect(buildStapleLines(input)).toHaveLength(1)
  })

  it('excludes an Auto-Trigger ingredient that is in_stock', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'Auto-Trigger' })]]),
      pantry: new Map([[10, { status: 'in_stock', manualOverride: false }]]),
    })
    expect(buildStapleLines(input)).toEqual([])
  })

  it('excludes a By Exception ingredient even if out_of_stock — staples are Auto-Trigger only', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'By Exception' })]]),
      pantry: new Map([[10, { status: 'out_of_stock', manualOverride: false }]]),
    })
    expect(buildStapleLines(input)).toEqual([])
  })

  it('carries no per-recipe sources — nothing planned asked for a staple', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'Auto-Trigger' })]]),
      pantry: new Map([[10, { status: 'out_of_stock', manualOverride: false }]]),
    })
    expect(buildStapleLines(input)[0].sources).toEqual([])
  })
})

describe('buildGroceryLines', () => {
  it('combines meal-driven and staple lines', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      ingredientMeta: new Map([
        [10, meta({ id: 10 })],
        [20, meta({ id: 20, sourcingType: 'Auto-Trigger' })],
      ]),
      pantry: new Map([[20, { status: 'out_of_stock', manualOverride: false }]]),
    })
    const lines = buildGroceryLines(input)
    expect(lines).toHaveLength(2)
    expect(lines).toContainEqual(expect.objectContaining({ ingredientId: 10, source: 'from_meal' }))
    expect(lines).toContainEqual(expect.objectContaining({ ingredientId: 20, source: 'staple' }))
  })
})

/**
 * Phase 8 (migration 0008) — explicit "never buy this" flags, checked in
 * both directions: an ingredient-id flag AND a display-text flag suppress
 * a line, but an ordinary unmatched line that ISN'T flagged must keep
 * appearing — CLAUDE.md's "a grocery item is never dropped because its
 * quantity failed to parse" rule, which this new filter must never widen
 * into. See generate.ts's isNeverPurchased doc comment for the full
 * reasoning on why these two rules read as similar but are opposite.
 */
describe('never-purchase filtering (Phase 8)', () => {
  it('drops a never-purchase INGREDIENT contributed by a planned meal', () => {
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[10, meta({ id: 10 })]]),
      neverPurchaseIngredients: new Set([10]),
    })
    expect(buildMealDrivenLines(input)).toEqual([])
  })

  it('drops a never-purchase TEXT line, matched on the NORMALIZED key', () => {
    // The rule is recorded as "Reserved Water" but the recipe line's own
    // display_text is "reserved  water" (double space, different case) —
    // exercising normalizeForMatch's actual job, not a coincidental
    // string-equality match.
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: null, displayText: 'reserved  water', amount: 1, unit: 'cup' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      neverPurchaseTexts: new Set(['reserved water']), // normalizeForMatch('Reserved Water')
    })
    expect(buildMealDrivenLines(input)).toEqual([])
  })

  it('does not touch a never-purchase-TEXT rule when the ingredient IS linked — text rules only apply to null-ingredient lines', () => {
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: 10, displayText: 'reserved water', amount: 1, unit: 'cup' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[10, meta({ id: 10 })]]),
      neverPurchaseTexts: new Set(['reserved water']),
    })
    expect(buildMealDrivenLines(input)).toHaveLength(1)
  })

  it('drops a never-purchase Auto-Trigger staple from buildStapleLines', () => {
    const input = baseInput({
      ingredientMeta: new Map([[10, meta({ id: 10, sourcingType: 'Auto-Trigger' })]]),
      pantry: new Map([[10, { status: 'out_of_stock', manualOverride: false }]]),
      neverPurchaseIngredients: new Set([10]),
    })
    expect(buildStapleLines(input)).toEqual([])
  })

  // The regression guard: this filter must never widen into "drop anything
  // that couldn't be matched." An ordinary unmatched display-text line NOT
  // present in either never-purchase set still has to produce a name-only
  // line, exactly as it does without Phase 8 in the picture at all.
  it('regression guard: an ordinary unmatched display-text line NOT in the never-purchase set still produces a line', () => {
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: null, displayText: 'warm water', amount: 1, unit: 'cup' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      neverPurchaseTexts: new Set(['reserved water']), // a DIFFERENT text is flagged — this one is not
    })
    expect(buildMealDrivenLines(input)).toEqual([expect.objectContaining({ ingredientId: null, displayName: 'warm water' })])
  })
})

describe('reconcileGroceryItems — rebuild merges, never clobbers', () => {
  const line = (over: Partial<GeneratedLine> = {}): GeneratedLine => ({
    ingredientId: 10,
    displayName: null,
    unit: 'cup',
    amountTotal: 2,
    quantities: [{ amount: 2, unit: 'cup' }],
    source: 'from_meal',
    pantryCovered: false,
    store: 'Food Lion',
    aisle: 'Produce',
    sources: [],
    ...over,
  })

  /**
   * Existing rows default to `store: null, aisle: null` so that every row in
   * the identity-matching tests below is genuinely *changed* relative to
   * `line()` (which resolves to Food Lion / Produce) and therefore still
   * lands in `toUpdate`. Those tests are about identity, not about change
   * detection — the skip-unchanged behaviour has its own tests at the end.
   */
  const existingItem = (over: Partial<ExistingGroceryItem> & { id: number }): ExistingGroceryItem => ({
    ingredientId: 10,
    displayName: null,
    unit: 'cup',
    amountTotal: 2,
    source: 'from_meal',
    pantryCovered: false,
    status: 'needed',
    store: null,
    aisle: null,
    hasSources: false,
    ...over,
  })

  it('inserts a genuinely new computed line', () => {
    const result = reconcileGroceryItems([], [line()])
    expect(result.toInsert).toHaveLength(1)
    expect(result.toUpdate).toHaveLength(0)
    expect(result.toDeleteIds).toHaveLength(0)
  })

  it('updates an existing needed item that still matches', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1 }),
    ]
    const result = reconcileGroceryItems(existing, [line({ })])
    expect(result.toUpdate).toEqual([{ id: 1, line: line() }])
    expect(result.toInsert).toEqual([])
    expect(result.toDeleteIds).toEqual([])
  })

  it('preserves a bought item\'s status by refreshing it in place rather than deleting and reinserting', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, status: 'bought' }),
    ]
    const result = reconcileGroceryItems(existing, [line()])
    expect(result.toUpdate).toEqual([{ id: 1, line: line() }])
    expect(result.toDeleteIds).toEqual([])
  })

  it('deletes a needed item no longer justified by the plan', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: 99, amountTotal: 1 }),
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([1])
  })

  it('does NOT delete a bought item that no longer matches the plan — history is preserved', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: 99, amountTotal: 1, status: 'bought' }),
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([])
  })

  it('does NOT delete a skipped item that no longer matches the plan', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: 99, amountTotal: 1, status: 'skipped' }),
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([])
  })

  it('leaves a standalone manual item untouched, and absorbs a redundant manual item when a meal line matches', () => {
    // Standalone manual item (not in computed) -> untouched
    const standalone = existingItem({ id: 1, ingredientId: 777, source: 'manual' })
    const standaloneResult = reconcileGroceryItems([standalone], [line({ ingredientId: 10 })])
    expect(standaloneResult.toUpdate).toEqual([])
    expect(standaloneResult.toDeleteIds).toEqual([])
    expect(standaloneResult.toInsert).toHaveLength(1)

    // Manual item for the same ingredient as a computed meal line -> absorbed in place
    const matchingManual = existingItem({ id: 2, ingredientId: 10, source: 'manual', status: 'bought' })
    const absorbResult = reconcileGroceryItems([matchingManual], [line({ ingredientId: 10 })])
    expect(absorbResult.toUpdate).toEqual([{ id: 2, line: line({ ingredientId: 10 }) }])
    expect(absorbResult.toInsert).toEqual([])
    expect(absorbResult.toDeleteIds).toEqual([])

    // Both a needed managed row and a redundant needed manual row -> managed survives, manual deleted
    const managedRow = existingItem({ id: 3, ingredientId: 10, source: 'from_meal', status: 'needed' })
    const redundantManual = existingItem({ id: 4, ingredientId: 10, source: 'manual', status: 'needed' })
    const dedupResult = reconcileGroceryItems([managedRow, redundantManual], [line({ ingredientId: 10 })])
    expect(dedupResult.toUpdate).toEqual([{ id: 3, line: line({ ingredientId: 10 }) }])
    expect(dedupResult.toDeleteIds).toEqual([4])
  })

  it('matches display-text-only lines by normalized name, not identity', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: null, displayName: 'Warm Water' }),
    ]
    const computed = [line({ ingredientId: null, displayName: 'warm water' })]
    const result = reconcileGroceryItems(existing, computed)
    expect(result.toUpdate).toHaveLength(1)
    expect(result.toInsert).toHaveLength(0)
  })

  // Regression, found live during Phase 2A browser verification
  // (docs/PROGRESS.md): the same ingredient can legitimately be BOTH a
  // meal-driven need (unparsed, no unit) AND an Auto-Trigger staple (also
  // no unit) at once. Before `kind` was added to the identity key, these
  // two DISTINCT existing rows collapsed into the same Map slot — one of
  // them got silently deleted as "unmatched" on the very next rebuild,
  // even though both were still genuinely 'needed'. This test would have
  // caught it: it reproduces the exact colliding shape (same
  // ingredientId, same null unit, different source) on both sides.
  it('never merges a meal-driven line and a staple line for the same ingredient — they stay two rows', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: 42, unit: null, amountTotal: null }),
      existingItem({ id: 2, ingredientId: 42, unit: null, amountTotal: null, source: 'staple' }),
    ]
    const computed: GeneratedLine[] = [
      { ingredientId: 42, displayName: null, amountTotal: null, unit: null, quantities: [{ amount: null, unit: null }], source: 'from_meal', pantryCovered: false, store: 'Food Lion', aisle: 'Produce', sources: [{ recipeId: 5, amount: null, unit: null, assignedDate: null }] },
      { ingredientId: 42, displayName: null, amountTotal: null, unit: null, quantities: [], source: 'staple', pantryCovered: false, store: 'Food Lion', aisle: 'Produce', sources: [] },
    ]
    const result = reconcileGroceryItems(existing, computed)
    // Both existing rows survive, matched independently — neither gets
    // orphaned into toDeleteIds, and neither computed line silently
    // doubles up onto the other row.
    expect(result.toDeleteIds).toEqual([])
    expect(result.toUpdate).toHaveLength(2)
    expect(result.toUpdate.map((u) => u.id).sort()).toEqual([1, 2])
    expect(result.toInsert).toEqual([])
  })

  it('collapses pre-existing split needed rows for the same ingredient into ONE unified row', () => {
    const existing: ExistingGroceryItem[] = [
      existingItem({ id: 1, ingredientId: 369, unit: null, amountTotal: 1 }),
      existingItem({ id: 2, ingredientId: 369, unit: null, amountTotal: null }),
    ]
    const computed: GeneratedLine[] = [
      {
        ingredientId: 369,
        displayName: null,
        amountTotal: 1,
        unit: null,
        quantities: [{ amount: 1, unit: null }, { amount: null, unit: null }],
        source: 'from_meal',
        pantryCovered: false,
        store: 'Food Lion',
        aisle: 'Produce',
        sources: [],
      },
    ]
    const result = reconcileGroceryItems(existing, computed)
    expect(result.toUpdate).toHaveLength(1)
    expect(result.toUpdate[0].id).toBe(1)
    expect(result.toDeleteIds).toEqual([2])
    expect(result.toInsert).toEqual([])
  })
})

/**
 * Phase 4. A rebuild used to rewrite every matched row unconditionally,
 * which for a real list meant ~300 staple rows getting an UPDATE and a
 * sources DELETE apiece that changed nothing. Against remote D1 that write
 * volume ran the request past the client's abort bound, and a client abort
 * cancels the Worker mid-write — so the visible symptom was a half-built
 * list and a "couldn't load the grocery list" screen, not a slow rebuild.
 * See docs/PROGRESS.md's Phase 4 section.
 *
 * The load-bearing invariant here is the second test: skipped means
 * *matched*, not *absent*. If a skipped row ever fell through to
 * `toDeleteIds`, every unchanged staple would be deleted on every rebuild —
 * far worse than the problem being solved.
 */
describe('reconcileGroceryItems — skips rows a rebuild would rewrite to what they already hold', () => {
  const stapleLine = (over: Partial<GeneratedLine> = {}): GeneratedLine => ({
    ingredientId: 42,
    displayName: null,
    unit: null,
    amountTotal: null,
    quantities: [],
    source: 'staple',
    pantryCovered: false,
    store: 'Food Lion',
    aisle: 'Produce',
    sources: [],
    ...over,
  })

  const stapleRow = (over: Partial<ExistingGroceryItem> = {}): ExistingGroceryItem => ({
    id: 1,
    ingredientId: 42,
    displayName: null,
    unit: null,
    amountTotal: null,
    source: 'staple',
    pantryCovered: false,
    status: 'needed',
    store: 'Food Lion',
    aisle: 'Produce',
    hasSources: false,
    ...over,
  })

  it('emits no update for an identical staple row', () => {
    const result = reconcileGroceryItems([stapleRow()], [stapleLine()])
    expect(result.toUpdate).toEqual([])
    expect(result.toInsert).toEqual([])
  })

  it('still treats a skipped row as matched, so it is never deleted', () => {
    const result = reconcileGroceryItems([stapleRow()], [stapleLine()])
    expect(result.toDeleteIds).toEqual([])
  })

  it('updates when the store moved (the ingredient master was edited)', () => {
    const result = reconcileGroceryItems([stapleRow({ store: 'Food Lion' })], [stapleLine({ store: 'GMart' })])
    expect(result.toUpdate).toHaveLength(1)
  })

  it('updates when the aisle moved', () => {
    const result = reconcileGroceryItems([stapleRow({ aisle: 'Produce' })], [stapleLine({ aisle: 'Dairy' })])
    expect(result.toUpdate).toHaveLength(1)
  })

  /**
   * A row carrying source rows can never be skipped: the computed line's
   * sources are not compared field by field, so the only safe answer is to
   * rewrite them. Cheap in practice — meal-driven lines are ~26 of a ~300
   * row list, and the staples that dominate the volume carry none.
   */
  it('never skips a row that has source rows today', () => {
    const result = reconcileGroceryItems([stapleRow({ hasSources: true })], [stapleLine()])
    expect(result.toUpdate).toHaveLength(1)
  })

  it('never skips a row whose computed line brings sources', () => {
    const withSources = stapleLine({ source: 'from_meal', sources: [{ recipeId: 5, amount: null, unit: null, assignedDate: null }] })
    const result = reconcileGroceryItems([stapleRow({ source: 'from_meal' })], [withSources])
    expect(result.toUpdate).toHaveLength(1)
  })

  it('leaves a bought row untouched when nothing about it changed', () => {
    const result = reconcileGroceryItems([stapleRow({ status: 'bought' })], [stapleLine()])
    expect(result.toUpdate).toEqual([])
    expect(result.toDeleteIds).toEqual([])
  })

  it('collapses a realistic full staple section to zero writes', () => {
    const rows = Array.from({ length: 300 }, (_, i) => stapleRow({ id: i + 1, ingredientId: i + 1 }))
    const lines = rows.map((r) => stapleLine({ ingredientId: r.ingredientId }))
    const result = reconcileGroceryItems(rows, lines)
    expect(result.toUpdate).toEqual([])
    expect(result.toInsert).toEqual([])
    expect(result.toDeleteIds).toEqual([])
  })
})

/**
 * Regression: the crash Phase 3's live verification found (see
 * generate.ts's `neededComponents` note and docs/PROGRESS.md's Phase 3
 * section). Two planned meals requiring the SAME out-of-stock component
 * used to contribute that component's ingredients twice under one
 * recipeId, which violated grocery_item_sources' UNIQUE (grocery_item_id,
 * recipe_id) and 500ed the entire rebuild.
 */
describe('buildMealDrivenLines — one out-of-stock component shared by two meals', () => {
  const sharedComponentInput = (dates: [string | null, string | null]) =>
    baseInput({
      entries: [
        { recipeId: 1, assignedDate: dates[0] },
        { recipeId: 2, assignedDate: dates[1] },
      ],
      recipeIngredientsByRecipe: new Map([
        [1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]],
        [2, [{ recipeId: 2, ingredientId: 11, displayText: null, amount: 1, unit: 'cup' }]],
        [99, [{ recipeId: 99, ingredientId: 20, displayText: null, amount: 2, unit: 'lb' }]],
      ]),
      requiredComponentLinks: [
        { recipeId: 1, componentRecipeId: 99 },
        { recipeId: 2, componentRecipeId: 99 },
      ],
      componentInStock: new Set<number>(),
      ingredientMeta: new Map([
        [10, meta({ id: 10 })],
        [11, meta({ id: 11 })],
        [20, meta({ id: 20 })],
      ]),
    })

  it('emits exactly one source row for the component, not one per requesting meal', () => {
    const lines = buildMealDrivenLines(sharedComponentInput(['2026-08-11', '2026-08-13']))
    const componentLine = lines.find((l) => l.ingredientId === 20)!
    expect(componentLine.sources).toHaveLength(1)
    expect(componentLine.sources[0].recipeId).toBe(99)
  })

  it('never emits two sources with the same recipeId on any line (the UNIQUE constraint)', () => {
    const lines = buildMealDrivenLines(sharedComponentInput(['2026-08-11', '2026-08-13']))
    for (const line of lines) {
      const recipeIds = line.sources.map((s) => s.recipeId)
      expect(new Set(recipeIds).size).toBe(recipeIds.length)
    }
  })

  it('counts the component as one batch, not one per meal (no yield model until §6.10)', () => {
    const lines = buildMealDrivenLines(sharedComponentInput([null, null]))
    expect(lines.find((l) => l.ingredientId === 20)).toMatchObject({ amountTotal: 2, unit: 'lb' })
  })

  it('carries the earliest requesting meal\'s day chip', () => {
    const lines = buildMealDrivenLines(sharedComponentInput(['2026-08-13', '2026-08-11']))
    expect(lines.find((l) => l.ingredientId === 20)!.sources[0].assignedDate).toBe('2026-08-11')
  })

  it('prefers a real date over an unassigned meal for the day chip', () => {
    const lines = buildMealDrivenLines(sharedComponentInput([null, '2026-08-12']))
    expect(lines.find((l) => l.ingredientId === 20)!.sources[0].assignedDate).toBe('2026-08-12')
  })

  it('still skips the component entirely when it is in stock (D4)', () => {
    const input = sharedComponentInput(['2026-08-11', '2026-08-13'])
    input.componentInStock = new Set([99])
    expect(buildMealDrivenLines(input).find((l) => l.ingredientId === 20)).toBeUndefined()
  })
})

/**
 * Phase 8 end-to-end: flipping an ingredient to never-purchase needs no
 * special-cased delete path (see the Phase 8 note on reconcileGroceryItems
 * above) — it disappears from `computed` on the next rebuild same as any
 * ingredient dropped from the plan, and the existing "already decided this
 * trip" rule (bought/skipped survive; needed doesn't) still governs.
 */
describe('reconcileGroceryItems — a needed row for a since-flagged never-purchase ingredient', () => {
  const existingRow = (over: Partial<ExistingGroceryItem> & { id: number }): ExistingGroceryItem => ({
    ingredientId: 42,
    displayName: null,
    unit: 'lb',
    amountTotal: 2,
    source: 'from_meal',
    pantryCovered: false,
    status: 'needed',
    store: 'Food Lion',
    aisle: 'Produce',
    hasSources: false,
    ...over,
  })

  it('is deleted once the ingredient is never-purchase and the plan no longer computes a line for it', () => {
    // Ingredient 42 used to be planned (hence the existing 'needed' row),
    // but is now flagged never-purchase — buildMealDrivenLines correctly
    // computes zero lines for it on this rebuild.
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: 42, displayText: null, amount: 2, unit: 'lb' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[42, meta({ id: 42 })]]),
      neverPurchaseIngredients: new Set([42]),
    })
    const computed = buildMealDrivenLines(input)
    const result = reconcileGroceryItems([existingRow({ id: 1, status: 'needed' })], computed)
    expect(result.toDeleteIds).toEqual([1])
  })

  it('leaves a bought row for the same now-never-purchase ingredient alone — "already decided this trip" still wins', () => {
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: 42, displayText: null, amount: 2, unit: 'lb' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[42, meta({ id: 42 })]]),
      neverPurchaseIngredients: new Set([42]),
    })
    const computed = buildMealDrivenLines(input)
    const result = reconcileGroceryItems([existingRow({ id: 1, status: 'bought' })], computed)
    expect(result.toDeleteIds).toEqual([])
  })

  it('leaves a skipped row for the same now-never-purchase ingredient alone', () => {
    const rows: RecipeIngredientRow[] = [{ recipeId: 1, ingredientId: 42, displayText: null, amount: 2, unit: 'lb' }]
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, rows]]),
      ingredientMeta: new Map([[42, meta({ id: 42 })]]),
      neverPurchaseIngredients: new Set([42]),
    })
    const computed = buildMealDrivenLines(input)
    const result = reconcileGroceryItems([existingRow({ id: 1, status: 'skipped' })], computed)
    expect(result.toDeleteIds).toEqual([])
  })
})

describe('buildMealDrivenLines — Screenshot 2 & 3 pantryCovered dedup & text rules', () => {
  it('regression (Screenshots 2 & 3 — Olive Oil / Oregano): emits strictly ONE pantryCovered line per ingredient even when amounts mix quantified and NULL', () => {
    const input = baseInput({
      entries: [
        { recipeId: 1, assignedDate: null },
        { recipeId: 2, assignedDate: null },
        { recipeId: 3, assignedDate: null },
      ],
      recipeIngredientsByRecipe: new Map([
        [1, [{ recipeId: 1, ingredientId: 262, displayText: null, amount: 2, unit: 'tbsp' }]],
        [2, [{ recipeId: 2, ingredientId: 262, displayText: null, amount: null, unit: null }]],
        [3, [{ recipeId: 3, ingredientId: 262, displayText: null, amount: null, unit: null }]],
      ]),
      ingredientMeta: new Map([[262, meta({ id: 262 })]]),
      pantry: new Map([[262, { status: 'in_stock', manualOverride: false }]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      ingredientId: 262,
      pantryCovered: true,
      quantities: [{ amount: 2, unit: 'tbsp' }, { amount: null, unit: null }],
    })
    expect(lines[0].sources).toHaveLength(3)
  })

  it('applies linkTextRules and splitTextRules to unlinked recipe_ingredients rows during generation', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([
        [
          1,
          [
            { recipeId: 1, ingredientId: null, displayText: 'thinly sliced scallions', amount: 2, unit: 'tbsp' },
            { recipeId: 1, ingredientId: null, displayText: 'salt and pepper', amount: null, unit: null },
          ],
        ],
      ]),
      ingredientMeta: new Map([
        [10, meta({ id: 10 })],
        [20, meta({ id: 20 })],
        [30, meta({ id: 30 })],
      ]),
      linkTextRules: new Map([['thinly sliced scallions', 10]]),
      splitTextRules: new Map([['salt and pepper', [20, 30]]]),
    })
    const lines = buildMealDrivenLines(input)
    expect(lines.map((l) => l.ingredientId).sort((a, b) => a! - b!)).toEqual([10, 20, 30])
  })
})
