import { describe, expect, it } from 'vitest'
import { buildDemoSeedSql } from './seed-demo.ts'

describe('buildDemoSeedSql', () => {
  it('generates clean, deterministic demo seed SQL covering recipes, nutrition, pool, and grocery list', () => {
    const sql = buildDemoSeedSql(new Date('2026-12-14T12:00:00.000Z'))
    expect(sql).toContain('DELETE FROM recipes;')
    expect(sql).toContain('INSERT INTO ingredients ')
    expect(sql).toContain('INSERT INTO ingredient_unit_weights ')
    expect(sql).toContain('INSERT INTO recipes ')
    expect(sql).toContain('INSERT INTO images ')
    expect(sql).toContain('INSERT INTO recipe_components ')
    expect(sql).toContain('INSERT INTO component_stock ')
    expect(sql).toContain('INSERT INTO household_rules ')
    expect(sql).toContain('INSERT INTO breakfast_rotation ')
    expect(sql).toContain('INSERT INTO meal_plans ')
    expect(sql).toContain('INSERT INTO grocery_lists ')
    expect(sql).toContain('INSERT INTO grocery_items ')
    expect(sql).toContain('INSERT INTO grocery_item_sources ')
    // Multi-part Cook Mode headers parsed cleanly
    expect(sql).toContain("'Marinade & Sauce'")
    expect(sql).toContain("'Stir-Fry'")
    // Household dietary constraints included
    expect(sql).toContain("'never_recommend'")
    expect(sql).toContain("'solo_lunch_only'")
  })
})
