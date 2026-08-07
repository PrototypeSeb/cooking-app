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

describe('buildMealDrivenLines — step 3 (pantry subtraction)', () => {
  it('excludes an in-stock ingredient with no override', () => {
    const input = baseInput({
      entries: [{ recipeId: 1, assignedDate: null }],
      recipeIngredientsByRecipe: new Map([[1, [{ recipeId: 1, ingredientId: 10, displayText: null, amount: 1, unit: 'cup' }]]]),
      pantry: new Map([[10, { status: 'in_stock', manualOverride: false }]]),
    })
    expect(buildMealDrivenLines(input)).toEqual([])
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

describe('reconcileGroceryItems — rebuild merges, never clobbers', () => {
  const line = (over: Partial<GeneratedLine> = {}): GeneratedLine => ({
    ingredientId: 10,
    displayName: null,
    unit: 'cup',
    amountTotal: 2,
    source: 'from_meal',
    store: 'Food Lion',
    aisle: 'Produce',
    sources: [],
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
      { id: 1, ingredientId: 10, displayName: null, unit: 'cup', amountTotal: 2, source: 'from_meal', status: 'needed' },
    ]
    const result = reconcileGroceryItems(existing, [line({ })])
    expect(result.toUpdate).toEqual([{ id: 1, line: line() }])
    expect(result.toInsert).toEqual([])
    expect(result.toDeleteIds).toEqual([])
  })

  it('preserves a bought item\'s status by refreshing it in place rather than deleting and reinserting', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 10, displayName: null, unit: 'cup', amountTotal: 2, source: 'from_meal', status: 'bought' },
    ]
    const result = reconcileGroceryItems(existing, [line()])
    expect(result.toUpdate).toEqual([{ id: 1, line: line() }])
    expect(result.toDeleteIds).toEqual([])
  })

  it('deletes a needed item no longer justified by the plan', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 99, displayName: null, unit: 'cup', amountTotal: 1, source: 'from_meal', status: 'needed' },
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([1])
  })

  it('does NOT delete a bought item that no longer matches the plan — history is preserved', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 99, displayName: null, unit: 'cup', amountTotal: 1, source: 'from_meal', status: 'bought' },
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([])
  })

  it('does NOT delete a skipped item that no longer matches the plan', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 99, displayName: null, unit: 'cup', amountTotal: 1, source: 'from_meal', status: 'skipped' },
    ]
    const result = reconcileGroceryItems(existing, [])
    expect(result.toDeleteIds).toEqual([])
  })

  it('never touches a manually-added item, matched or not', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 10, displayName: null, unit: 'cup', amountTotal: 2, source: 'manual', status: 'needed' },
    ]
    // Even though a computed line matches this key, manual items are
    // entirely outside generation — no update, no delete.
    const result = reconcileGroceryItems(existing, [line()])
    expect(result.toUpdate).toEqual([])
    expect(result.toDeleteIds).toEqual([])
    // The computed line still gets inserted as its own row — manual and
    // generated lines for the same ingredient can coexist; deduping them
    // is a UI/human decision, not this function's to make silently.
    expect(result.toInsert).toHaveLength(1)
  })

  it('matches display-text-only lines by normalized name, not identity', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: null, displayName: 'Warm Water', unit: 'cup', amountTotal: 2, source: 'from_meal', status: 'needed' },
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
      { id: 1, ingredientId: 42, displayName: null, unit: null, amountTotal: null, source: 'from_meal', status: 'needed' },
      { id: 2, ingredientId: 42, displayName: null, unit: null, amountTotal: null, source: 'staple', status: 'needed' },
    ]
    const computed: GeneratedLine[] = [
      { ingredientId: 42, displayName: null, amountTotal: null, unit: null, source: 'from_meal', store: 'Food Lion', aisle: 'Produce', sources: [{ recipeId: 5, amount: null, unit: null, assignedDate: null }] },
      { ingredientId: 42, displayName: null, amountTotal: null, unit: null, source: 'staple', store: 'Food Lion', aisle: 'Produce', sources: [] },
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

  // Second collision from the same investigation: the 'unparsed' bucket
  // (amount couldn't be parsed) and the 'unit:none' bucket (a real bare
  // number with no unit, e.g. "2 onions") both emit `unit: null` — without
  // `hasAmount` in the key they'd collide exactly like the staple case
  // above, merging a real quantity with a "couldn't parse this" line.
  it('never merges an unparsed line with a same-ingredient parsed-but-unitless line', () => {
    const existing: ExistingGroceryItem[] = [
      { id: 1, ingredientId: 42, displayName: null, unit: null, amountTotal: 2, source: 'from_meal', status: 'needed' },
      { id: 2, ingredientId: 42, displayName: null, unit: null, amountTotal: null, source: 'from_meal', status: 'needed' },
    ]
    const computed: GeneratedLine[] = [
      { ingredientId: 42, displayName: null, amountTotal: 2, unit: null, source: 'from_meal', store: 'Food Lion', aisle: 'Produce', sources: [] },
      { ingredientId: 42, displayName: null, amountTotal: null, unit: null, source: 'from_meal', store: 'Food Lion', aisle: 'Produce', sources: [] },
    ]
    const result = reconcileGroceryItems(existing, computed)
    expect(result.toDeleteIds).toEqual([])
    expect(result.toUpdate).toHaveLength(2)
    expect(result.toUpdate.map((u) => u.id).sort()).toEqual([1, 2])
    expect(result.toInsert).toEqual([])
  })
})
