/**
 * Assertions target generated SQL and bound parameters, not effects — these
 * builders never call `.first()`/`.all()`/`.batch()`, only `.prepare().bind()`,
 * so a fake implementing just that pair is enough (same shape as
 * routes/grocery.test.ts's fakeDb, trimmed to what this file needs).
 */
import { describe, expect, it } from 'vitest'
import {
  buildRecipeCreateStatements,
  buildRecipeCloneStatements,
  buildRecipeUpdateStatements,
  buildRecipeReplaceIngredientsStatements,
  buildRecipeReplaceStepsStatements,
  buildRecipeReplaceComponentsStatements,
  type RecipeCreatePayload,
  type RecipeClonePayload,
  type RecipeUpdatePayload,
  type RecipeReplaceIngredientsPayload,
  type RecipeReplaceStepsPayload,
  type RecipeReplaceComponentsPayload,
} from './create-recipe'

interface RecordedStatement {
  sql: string
  params: unknown[]
}

function fakeDb() {
  const statements: RecordedStatement[] = []
  const makeStatement = (sql: string) => ({
    bind: (...params: unknown[]) => {
      const stmt = { sql, params }
      statements.push(stmt)
      return stmt as unknown as D1PreparedStatement
    },
  })
  const db = { prepare: (sql: string) => makeStatement(sql) }
  return { db: db as unknown as D1Database, statements }
}

const basePayload = (over: Partial<RecipeCreatePayload> = {}): RecipeCreatePayload => ({
  slug: 'garlic-noodles',
  title: 'Garlic Noodles',
  origin: 'Web',
  ingredients: [],
  steps: [],
  ...over,
})

describe('buildRecipeCreateStatements — the slug-subquery design', () => {
  it('resolves recipe_id via the slug subquery in every recipe_ingredients and recipe_steps insert', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({
        ingredients: [{ ingredientId: 1, amount: 2, unit: 'cup' }],
        steps: [{ text: 'Boil water' }],
      }),
    )
    const dependent = statements.filter((s) => s.sql.includes('recipe_ingredients') || s.sql.includes('recipe_steps'))
    expect(dependent.length).toBeGreaterThan(0)
    for (const s of dependent) {
      expect(s.sql).toContain('(SELECT id FROM recipes WHERE slug = ?)')
      expect(s.params[0]).toBe('garlic-noodles')
    }
  })

  it('orders statements: new ingredients, then the recipe, then recipe_ingredients/recipe_steps', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({
        newIngredients: [{ name: 'Gochujang' }],
        ingredients: [{ ingredientName: 'Gochujang', amount: 1, unit: 'tbsp' }],
        steps: [{ text: 'Mix' }],
      }),
    )
    const kinds = statements.map((s) => {
      if (s.sql.startsWith('INSERT INTO ingredients')) return 'ingredient'
      if (s.sql.startsWith('INSERT INTO pantry_state')) return 'pantry_state'
      if (s.sql.startsWith('INSERT INTO recipes')) return 'recipe'
      if (s.sql.startsWith('INSERT INTO recipe_ingredients')) return 'recipe_ingredient'
      if (s.sql.startsWith('INSERT INTO recipe_steps')) return 'recipe_step'
      return 'other'
    })
    // pantry_state right after its ingredient — see this file's header on
    // why a new ingredient needs a pantry_state row too.
    expect(kinds).toEqual(['ingredient', 'pantry_state', 'recipe', 'recipe_ingredient', 'recipe_step'])
  })

  it('also inserts a pantry_state row for every newIngredient, resolved via the canonical/nocase subquery', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ newIngredients: [{ name: 'Gochujang' }] }))
    const pantryInsert = statements.find((s) => s.sql.startsWith('INSERT INTO pantry_state'))!
    expect(pantryInsert.sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(pantryInsert.sql).toContain('ON CONFLICT(ingredient_id) DO NOTHING')
    expect(pantryInsert.params).toEqual(['gochujang', 'Gochujang'])
  })

  it('emits ON CONFLICT DO NOTHING and canonical_key for new ingredients (Title-Cased)', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ newIngredients: [{ name: 'olive oil', containsAllergens: ['soy'] }] }))
    const ins = statements.find((s) => s.sql.startsWith('INSERT INTO ingredients'))!
    expect(ins.sql).toContain('ON CONFLICT DO NOTHING')
    expect(ins.params).toEqual(['Olive Oil', 'olive oil', JSON.stringify(['soy']), null, JSON.stringify([]), '[]', '[]', '[]'])
  })

  it('resolves ingredient_id by literal id when given', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientId: 42, amount: 1, unit: 'cup' }] }))
    const line = statements.find((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))!
    expect(line.sql).not.toContain('SELECT id FROM ingredients')
    // params: [slug, ingredientId, display_text, amount, unit, prep_note, group, is_optional, display_order]
    expect(line.params[1]).toBe(42)
  })

  it('resolves ingredient_id by canonical/nocase subquery when ingredientId is absent, and canonicalizes line.unit', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientName: 'gochujang', amount: 1, unit: 'Tbsp.' }] }))
    const line = statements.find((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))!
    expect(line.sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(line.params[1]).toBe('gochujang')
    expect(line.params[2]).toBe('Gochujang')
    expect(line.params[5]).toBe('tbsp')
  })

  it('a line with neither id nor name is still inserted, carrying display_text — never dropped', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({ ingredients: [{ displayText: 'a pinch of MSG, to taste', amount: null, unit: null }] }),
    )
    const line = statements.find((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))!
    expect(line.sql).toContain('NULL')
    // params: [slug, display_text, amount, unit, prep_note, group, is_optional, display_order] — no ingredient_id param bound
    expect(line.params).toEqual(['garlic-noodles', 'a pinch of MSG, to taste', null, null, null, null, 0, 0])
  })

  it('binds all four timeline fields plus part_label for every step, defaulting the ones the payload omits', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ steps: [{ text: 'Simmer for 20 minutes' }] }))
    const step = statements.find((s) => s.sql.startsWith('INSERT INTO recipe_steps'))!
    expect(step.sql).toContain('duration_minutes')
    expect(step.sql).toContain('is_passive')
    expect(step.sql).toContain('depends_on_steps')
    expect(step.sql).toContain('station')
    expect(step.sql).toContain('part_label')
    // params: [slug, step_number, text, duration_minutes, is_passive, depends_on_steps, station, part_label]
    expect(step.params).toEqual(['garlic-noodles', 1, 'Simmer for 20 minutes', null, 0, JSON.stringify([]), null, null])
  })

  it('binds explicit timeline fields and partLabel when the payload provides them', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({
        steps: [
          { text: 'Prep', station: 'prep', partLabel: 'Sauce' },
          { text: 'Sear', durationMinutes: 8, isPassive: false, station: 'stove', dependsOnSteps: [1], partLabel: 'Sauce' },
        ],
      }),
    )
    const steps = statements.filter((s) => s.sql.startsWith('INSERT INTO recipe_steps'))
    expect(steps[1].params).toEqual(['garlic-noodles', 2, 'Sear', 8, 0, JSON.stringify([1]), 'stove', 'Sauce'])
  })

  it('depends_on_steps defaults to [] for the first step of each part and [stepNumber - 1] within a part', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({
        steps: [
          { text: 'One', partLabel: 'Sauce' },
          { text: 'Two', partLabel: 'Sauce' },
          { text: 'Three', partLabel: 'Pasta' },
        ],
      }),
    )
    const steps = statements.filter((s) => s.sql.startsWith('INSERT INTO recipe_steps'))
    expect(steps[0].params[5]).toBe(JSON.stringify([]))
    expect(steps[1].params[5]).toBe(JSON.stringify([1]))
    expect(steps[2].params[5]).toBe(JSON.stringify([]))
  })

  it('recipe_verified is hardcoded 0 in SQL even if the payload smuggles recipeVerified: 1', () => {
    const { db, statements } = fakeDb()
    const payload = { ...basePayload(), recipeVerified: 1 } as RecipeCreatePayload & { recipeVerified: number }
    buildRecipeCreateStatements(db, payload)
    const recipe = statements.find((s) => s.sql.startsWith('INSERT INTO recipes'))!
    expect(recipe.sql).toContain('recipe_verified')
    expect(recipe.sql).toMatch(/,\s*0\s*\)\s*;\s*$/) // literal 0 in VALUES, not a bound placeholder
    expect(recipe.params).not.toContain(1)
  })

  it('display_order matches array index', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(
      db,
      basePayload({
        ingredients: [
          { ingredientId: 1, amount: 1, unit: 'cup' },
          { ingredientId: 2, amount: 2, unit: 'tbsp' },
        ],
      }),
    )
    const lines = statements.filter((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))
    expect(lines[0].params.at(-1)).toBe(0)
    expect(lines[1].params.at(-1)).toBe(1)
  })
})

describe('buildRecipeCreateStatements — validation', () => {
  it('rejects an empty slug', () => {
    expect(() => buildRecipeCreateStatements(fakeDb().db, basePayload({ slug: '' }))).toThrow(/slug/i)
  })

  it('rejects a slug with invalid characters', () => {
    expect(() => buildRecipeCreateStatements(fakeDb().db, basePayload({ slug: 'Garlic Noodles!' }))).toThrow(/slug/i)
  })

  it('rejects an empty title', () => {
    expect(() => buildRecipeCreateStatements(fakeDb().db, basePayload({ title: '' }))).toThrow(/title/i)
  })

  it('rejects an origin other than Web or Manual', () => {
    const payload = { ...basePayload(), origin: 'Original' } as unknown as RecipeCreatePayload
    expect(() => buildRecipeCreateStatements(fakeDb().db, payload)).toThrow(/origin/i)
  })

  it('rejects an invalid station on a step', () => {
    const payload = basePayload({ steps: [{ text: 'Broil', station: 'microwave' }] })
    expect(() => buildRecipeCreateStatements(fakeDb().db, payload)).toThrow(/station/i)
  })

  it('rejects an unknown allergen token on a new ingredient', () => {
    const payload = basePayload({ newIngredients: [{ name: 'Mystery Sauce', containsAllergens: ['gluten'] }] })
    expect(() => buildRecipeCreateStatements(fakeDb().db, payload)).toThrow(/allergen/i)
  })

  it('accepts a known allergen token', () => {
    const payload = basePayload({ newIngredients: [{ name: 'Soy Sauce', containsAllergens: ['soy'] }] })
    expect(() => buildRecipeCreateStatements(fakeDb().db, payload)).not.toThrow()
  })

  it('validates before emitting anything — a bad payload produces zero statements', () => {
    const { db, statements } = fakeDb()
    expect(() => buildRecipeCreateStatements(db, basePayload({ title: '' }))).toThrow()
    expect(statements).toEqual([])
  })
})

describe('buildRecipeCloneStatements', () => {
  const clonePayload = (over: Partial<RecipeClonePayload> = {}): RecipeClonePayload => ({
    slug: 'garlic-noodles-remix',
    title: 'Garlic Noodles (Remix)',
    sourceRecipeId: 17,
    ...over,
  })

  it('copies all four timeline fields plus part_label on recipe_steps', () => {
    const { db, statements } = fakeDb()
    buildRecipeCloneStatements(db, clonePayload())
    const stepCopy = statements.find((s) => s.sql.includes('INSERT INTO recipe_steps'))!
    expect(stepCopy.sql).toContain('duration_minutes')
    expect(stepCopy.sql).toContain('is_passive')
    expect(stepCopy.sql).toContain('depends_on_steps')
    expect(stepCopy.sql).toContain('station')
    expect(stepCopy.sql).toContain('part_label')
    expect(stepCopy.sql).toContain('FROM recipe_steps WHERE recipe_id = ?')
    expect(stepCopy.params).toEqual(['garlic-noodles-remix', 17])
  })

  it('sets parent_recipe_id to the source recipe id and resets verification/history', () => {
    const { db, statements } = fakeDb()
    buildRecipeCloneStatements(db, clonePayload())
    const recipeInsert = statements.find((s) => s.sql.startsWith('INSERT INTO recipes'))!
    expect(recipeInsert.sql).toContain('parent_recipe_id')
    expect(recipeInsert.params).toEqual(['garlic-noodles-remix', 'Garlic Noodles (Remix)', 17, 17])
    // recipe_verified, times_cooked, last_planned_at are literal 0/0/NULL in the SELECT list, not copied from source
    expect(recipeInsert.sql).toContain('recipe_verified')
    expect(recipeInsert.sql).toContain('notes, 0, NULL')
  })

  it('copies recipe_ingredients and recipe_components too', () => {
    const { db, statements } = fakeDb()
    buildRecipeCloneStatements(db, clonePayload())
    expect(statements.some((s) => s.sql.includes('INSERT INTO recipe_ingredients') && s.sql.includes('FROM recipe_ingredients WHERE recipe_id = ?'))).toBe(true)
    expect(statements.some((s) => s.sql.includes('INSERT INTO recipe_components') && s.sql.includes('FROM recipe_components WHERE recipe_id = ?'))).toBe(true)
  })

  it('the new recipe insert comes first, ahead of every dependent copy', () => {
    const { db, statements } = fakeDb()
    buildRecipeCloneStatements(db, clonePayload())
    expect(statements[0].sql.startsWith('INSERT INTO recipes')).toBe(true)
  })
})

describe('buildRecipeUpdateStatements', () => {
  it('carries the LWW guard: WHERE id = ? AND updated_at <= ?, and sets updated_at', () => {
    const { db, statements } = fakeDb()
    buildRecipeUpdateStatements(db, { recipeId: 5, title: 'New Title' }, '2026-08-07T10:00:00Z')
    const [stmt] = statements
    expect(stmt.sql).toContain('WHERE id = ? AND updated_at <= ?')
    expect(stmt.sql).toContain('updated_at = ?')
    expect(stmt.params.at(-1)).toBe('2026-08-07T10:00:00Z') // final WHERE bind
    expect(stmt.params.at(-2)).toBe(5) // id
  })

  it('leaves an omitted field untouched via COALESCE', () => {
    const { db, statements } = fakeDb()
    buildRecipeUpdateStatements(db, { recipeId: 5, title: 'New Title' }, '2026-08-07T10:00:00Z')
    const [stmt] = statements
    expect(stmt.sql).toContain('cuisine = COALESCE(?, cuisine)')
  })

  it('refuses to touch protected fields even if the payload carries them', () => {
    const { db, statements } = fakeDb()
    const payload = {
      recipeId: 5,
      title: 'New Title',
      slug: 'new-slug',
      origin: 'Manual',
      parentRecipeId: 99,
      timesCooked: 50,
      recipeVerified: 1,
    } as unknown as RecipeUpdatePayload
    buildRecipeUpdateStatements(db, payload, '2026-08-07T10:00:00Z')
    const [stmt] = statements
    expect(stmt.sql).not.toContain('slug')
    expect(stmt.sql).not.toContain('origin')
    expect(stmt.sql).not.toContain('parent_recipe_id')
    expect(stmt.sql).not.toContain('times_cooked')
    expect(stmt.sql).not.toContain('recipe_verified')
    expect(stmt.params).not.toContain('new-slug')
    expect(stmt.params).not.toContain(99)
    expect(stmt.params).not.toContain(50)
  })

  it('rejects a missing recipeId', () => {
    const payload = { title: 'No id' } as unknown as RecipeUpdatePayload
    expect(() => buildRecipeUpdateStatements(fakeDb().db, payload, '2026-08-07T10:00:00Z')).toThrow(/recipeId/i)
  })
})

/**
 * recipe_ingredients carries
 * `CHECK (ingredient_id IS NOT NULL OR display_text IS NOT NULL)` (migration
 * 0002), and D1 batches are transactional — so ONE row tripping that CHECK
 * rolls back the whole batch and the user loses the entire recipe they just
 * confirmed. These cover both ends of making that unreachable.
 */
describe('buildRecipeCreateStatements — the CHECK that could lose a whole recipe', () => {
  const displayTextOf = (statements: Array<{ sql: string; params: unknown[] }>) =>
    statements
      .filter((s) => s.sql.includes('INSERT INTO recipe_ingredients'))
      .map((s) => (s.sql.includes('canonical_key') ? s.params[3] : s.params[2]))

  it('carries the name as display_text when linking by name, so an unresolvable name degrades instead of failing', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientName: 'Gochujang' }] }))
    // The subquery yields NULL if that name isn't there; display_text is what
    // keeps the row legal and the line visible.
    expect(displayTextOf(statements)).toEqual(['Gochujang'])
  })

  it('prefers an explicit displayText over the name fallback', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientName: 'Gochujang', displayText: '1 tbsp gochujang' }] }))
    expect(displayTextOf(statements)).toEqual(['1 tbsp gochujang'])
  })

  it('leaves display_text null when a real id is linked — the join supplies the name', () => {
    const { db, statements } = fakeDb()
    buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientId: 42 }] }))
    expect(displayTextOf(statements)).toEqual([null])
  })

  it('rejects a line with no link and no text, naming which line', () => {
    const { db } = fakeDb()
    expect(() =>
      buildRecipeCreateStatements(db, basePayload({ ingredients: [{ ingredientId: 1 }, { amount: 2, unit: 'cup' }] })),
    ).toThrow(/line 2/)
  })

  it('rejects a whitespace-only displayText, which would satisfy the CHECK but render as an empty row', () => {
    const { db } = fakeDb()
    expect(() => buildRecipeCreateStatements(db, basePayload({ ingredients: [{ displayText: '   ' }] }))).toThrow(/empty row/)
  })
})

describe('buildRecipeReplaceIngredientsStatements', () => {
  const payload = (over: Partial<RecipeReplaceIngredientsPayload> = {}): RecipeReplaceIngredientsPayload => ({
    recipeId: 7,
    ingredients: [{ ingredientId: 42, amount: 2, unit: 'cup' }],
    ...over,
  })

  it('deletes the whole list before inserting the new one, both scoped to recipeId as a literal', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceIngredientsStatements(db, payload())
    const deleteIndex = statements.findIndex((s) => s.sql.startsWith('DELETE FROM recipe_ingredients'))
    const insertIndex = statements.findIndex((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))
    expect(deleteIndex).toBeGreaterThanOrEqual(0)
    expect(insertIndex).toBeGreaterThan(deleteIndex)
    expect(statements[deleteIndex].sql).toContain('WHERE recipe_id = ?')
    expect(statements[deleteIndex].params).toEqual([7])
    // No slug subquery — recipeId is bound directly as the first param, the
    // recipe already exists (unlike recipe.create's id-before-it-exists case).
    expect(statements[insertIndex].sql).not.toContain('SELECT id FROM recipes')
    expect(statements[insertIndex].params[0]).toBe(7)
  })

  it('inserts newIngredients before the delete, so a same-batch ingredientName resolves', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceIngredientsStatements(
      db,
      payload({ newIngredients: [{ name: 'Gochujang' }], ingredients: [{ ingredientName: 'Gochujang' }] }),
    )
    const newIngIndex = statements.findIndex((s) => s.sql.includes('INSERT INTO ingredients'))
    const deleteIndex = statements.findIndex((s) => s.sql.startsWith('DELETE FROM recipe_ingredients'))
    expect(newIngIndex).toBeGreaterThanOrEqual(0)
    expect(newIngIndex).toBeLessThan(deleteIndex)
  })

  it('also inserts a pantry_state row for every newIngredient here too', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceIngredientsStatements(db, payload({ newIngredients: [{ name: 'Gochujang' }] }))
    const pantryInsert = statements.find((s) => s.sql.startsWith('INSERT INTO pantry_state'))!
    expect(pantryInsert).toBeDefined()
    expect(pantryInsert.sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(pantryInsert.params).toEqual(['gochujang', 'Gochujang'])
  })

  it('canonicalizes line.unit on replace_ingredients', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceIngredientsStatements(db, payload({ ingredients: [{ ingredientId: 42, amount: 2, unit: 'cloves' }] }))
    const ins = statements.find((s) => s.sql.startsWith('INSERT INTO recipe_ingredients'))!
    expect(ins.params[4]).toBe('clove')
  })

  it('rejects a line with no link and no text, naming which line — same guarantee as recipe.create', () => {
    const { db } = fakeDb()
    expect(() => buildRecipeReplaceIngredientsStatements(db, payload({ ingredients: [{ amount: 1 }] }))).toThrow(/line 1/)
  })

  it('rejects a missing recipeId', () => {
    const payloadNoId = { ingredients: [] } as unknown as RecipeReplaceIngredientsPayload
    expect(() => buildRecipeReplaceIngredientsStatements(fakeDb().db, payloadNoId)).toThrow(/recipeId/i)
  })
})

describe('buildRecipeReplaceStepsStatements', () => {
  it('deletes the whole list before inserting, scoped to recipeId as a literal', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceStepsStatements(db, { recipeId: 7, stepTexts: ['Boil water for 5 minutes', 'Add noodles'] })
    const deleteIndex = statements.findIndex((s) => s.sql.startsWith('DELETE FROM recipe_steps'))
    const insertIndexes = statements.map((s, i) => (s.sql.startsWith('INSERT INTO recipe_steps') ? i : -1)).filter((i) => i >= 0)
    expect(deleteIndex).toBe(0)
    expect(insertIndexes.length).toBe(2)
    for (const i of insertIndexes) expect(i).toBeGreaterThan(deleteIndex)
  })

  it('re-derives timeline fields and part_label from the edited text via parseSteps, rather than leaving them stale', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceStepsStatements(db, { recipeId: 7, stepTexts: ['Sauce:', 'Simmer for 20 minutes on the stove'] })
    const inserts = statements.filter((s) => s.sql.startsWith('INSERT INTO recipe_steps'))
    // Header line is not inserted as a step; only the real step is inserted with part_label = 'Sauce'
    expect(inserts).toHaveLength(1)
    const insert = inserts[0]
    // params: recipeId, step_number, text, duration_minutes, is_passive, depends_on_steps, station, part_label
    expect(insert.params[0]).toBe(7)
    expect(insert.params[1]).toBe(1)
    expect(insert.params[3]).toBe(20) // duration parsed from "20 minutes"
    expect(insert.params[6]).toBe('stove') // station parsed from "on the stove"
    expect(insert.params[7]).toBe('Sauce') // part_label parsed from "Sauce:"
  })

  it('rejects a missing recipeId', () => {
    const payloadNoId = { stepTexts: [] } as unknown as RecipeReplaceStepsPayload
    expect(() => buildRecipeReplaceStepsStatements(fakeDb().db, payloadNoId)).toThrow(/recipeId/i)
  })
})

describe('buildRecipeReplaceComponentsStatements', () => {
  it('deletes the whole list before inserting, scoped to recipeId as a literal', () => {
    const { db, statements } = fakeDb()
    buildRecipeReplaceComponentsStatements(db, { recipeId: 7, components: [{ componentRecipeId: 12, isRequired: true }] })
    const deleteIndex = statements.findIndex((s) => s.sql.startsWith('DELETE FROM recipe_components'))
    const insertIndex = statements.findIndex((s) => s.sql.startsWith('INSERT INTO recipe_components'))
    expect(deleteIndex).toBe(0)
    expect(insertIndex).toBeGreaterThan(deleteIndex)
    expect(statements[deleteIndex].params).toEqual([7])
    expect(statements[insertIndex].params).toEqual([7, 12, 1])
  })

  it('rejects a recipe naming itself as its own component', () => {
    const { db } = fakeDb()
    expect(() =>
      buildRecipeReplaceComponentsStatements(db, { recipeId: 7, components: [{ componentRecipeId: 7, isRequired: true }] }),
    ).toThrow(/cannot require itself/)
  })

  it('rejects a missing recipeId', () => {
    const payloadNoId = { components: [] } as unknown as RecipeReplaceComponentsPayload
    expect(() => buildRecipeReplaceComponentsStatements(fakeDb().db, payloadNoId)).toThrow(/recipeId/i)
  })
})
