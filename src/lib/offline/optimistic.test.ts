import { describe, expect, it } from 'vitest'
import { applyGroceryOpOptimistically, applyPlanOpOptimistically, type QueuedOpLike } from './optimistic'
import type { GroceryItem, GroceryList, IngredientMasterItem, Plan, PlanEntry } from '../api'

function makeItem(overrides: Partial<GroceryItem> = {}): GroceryItem {
  return {
    id: 1,
    ingredientId: 10,
    name: 'Bacon',
    amountTotal: 1,
    unit: 'lb',
    source: 'from_meal',
    store: 'Food Lion',
    aisle: 'Meat',
    isSpecialtyStore: false,
    status: 'needed',
    skipReason: null,
    substitutedIngredientName: null,
  preferredBrand: null,
    pantryStatus: null,
    sources: [],
    ...overrides,
  }
}

function makeList(items: GroceryItem[], staples: GroceryItem[] = []): GroceryList {
  return { listId: 1, planId: 1, completedAt: null, items, staples }
}

function makeOp(type: QueuedOpLike['type'], payload: Record<string, unknown>): QueuedOpLike {
  return { opId: 'op-1', type, payload, clientTs: '2026-08-08T12:00:00.000Z' }
}

describe('applyGroceryOpOptimistically', () => {
  it('marks an item bought without waiting for the network', () => {
    const list = makeList([makeItem({ id: 1, status: 'needed' })])
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.set_status', { itemId: 1, status: 'bought' }))
    expect(next.items[0].status).toBe('bought')
    expect(next.items[0].skipReason).toBeNull()
  })

  it('records a substitute name from the cached ingredient master, not just the id', () => {
    const list = makeList([makeItem({ id: 1, status: 'needed' })])
    // `neverPurchase` is Phase 8 (migration 0008). It rides along on the
    // cached master but has no bearing on optimistic grocery patching —
    // never-purchase filtering happens server-side at generation time
    // (grocery/generate.ts), so this fixture just has to satisfy the type.
    const master: IngredientMasterItem[] = [
      { id: 99, name: 'White Onion', defaultStore: 'Food Lion', groceryLocation: ['Produce'], substitutes: [], neverPurchase: false },
    ]
    const next = applyGroceryOpOptimistically(
      list,
      makeOp('grocery.set_status', { itemId: 1, status: 'skipped', skipReason: 'substituting', substitutedIngredientId: 99 }),
      master,
    )
    expect(next.items[0].status).toBe('skipped')
    expect(next.items[0].skipReason).toBe('substituting')
    expect(next.items[0].substitutedIngredientName).toBe('White Onion')
  })

  it('finds the item in staples too, not just items', () => {
    const list = makeList([], [makeItem({ id: 5, source: 'staple', status: 'needed' })])
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.set_status', { itemId: 5, status: 'bought' }))
    expect(next.staples[0].status).toBe('bought')
  })

  it('appends a temp row for a manual add, resolving name/store from the ingredient master', () => {
    const list = makeList([])
    const master: IngredientMasterItem[] = [
      { id: 42, name: 'Cilantro', defaultStore: 'GMart', groceryLocation: ['Produce'], substitutes: [], neverPurchase: false },
    ]
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.add_manual', { ingredientId: 42 }), master)
    expect(next.items).toHaveLength(1)
    expect(next.items[0].name).toBe('Cilantro')
    expect(next.items[0].store).toBe('GMart')
    expect(next.items[0].id).toBeLessThan(0) // temp id, never collides with a real server id
  })

  it('degrades to displayName when the ingredient has no master entry — never drops the add', () => {
    const list = makeList([])
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.add_manual', { displayName: 'Something weird' }))
    expect(next.items[0].name).toBe('Something weird')
  })

  it('sets completedAt from the op clientTs on complete_trip', () => {
    const list = makeList([])
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.complete_trip', { listId: 1 }))
    expect(next.completedAt).toBe('2026-08-08T12:00:00.000Z')
  })

  it('leaves the list untouched for an op it does not know how to apply optimistically', () => {
    const list = makeList([makeItem()])
    const next = applyGroceryOpOptimistically(list, makeOp('pantry.set_status', { ingredientId: 1, status: 'in_stock' }))
    expect(next).toEqual(list)
  })
})

function makeEntry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 1,
    recipeId: 100,
    recipeSlug: 'cajun-chicken-pasta',
    recipeTitle: 'Cajun Chicken Pasta',
    heroImageKey: null,
    mealType: 'Dinner',
    cuisine: 'Cajun',
    cookTimeMinutes: 30,
    isComponent: false,
    assignedDate: null,
    slot: 'dinner',
    status: 'planned',
    autoAdded: false,
    warnings: [],
    ...overrides,
  }
}

function makePlan(entries: PlanEntry[]): Plan {
  return { planId: 1, startDate: '2026-08-08', entries, freezer: [] }
}

describe('applyPlanOpOptimistically', () => {
  it('moves an entry to a new day', () => {
    const plan = makePlan([makeEntry({ id: 1, assignedDate: null })])
    const next = applyPlanOpOptimistically(plan, makeOp('plan.move_entry', { entryId: 1, assignedDate: '2026-08-11' }))
    expect(next.entries[0].assignedDate).toBe('2026-08-11')
  })

  it('removes an entry', () => {
    const plan = makePlan([makeEntry({ id: 1 }), makeEntry({ id: 2 })])
    const next = applyPlanOpOptimistically(plan, makeOp('plan.remove_entry', { entryId: 1 }))
    expect(next.entries.map((e) => e.id)).toEqual([2])
  })

  it('marks an entry cooked', () => {
    const plan = makePlan([makeEntry({ id: 1, status: 'planned' })])
    const next = applyPlanOpOptimistically(plan, makeOp('plan.set_status', { entryId: 1, status: 'cooked' }))
    expect(next.entries[0].status).toBe('cooked')
  })

  it('does not fabricate a new entry for plan.add_entry — no recipe display data is available offline', () => {
    const plan = makePlan([])
    const next = applyPlanOpOptimistically(plan, makeOp('plan.add_entry', { recipeId: 1, slot: 'dinner' }))
    expect(next.entries).toHaveLength(0)
  })
})

describe('applyGroceryOpOptimistically — grocery.add_manual dedup & pantryCovered promotion', () => {
  it('no-ops when an uncovered needed item with matching ingredientId already exists', () => {
    const list = makeList([makeItem({ id: 10, ingredientId: 42, name: 'Garlic', status: 'needed' })])
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.add_manual', { ingredientId: 42 }))
    expect(next.items).toHaveLength(1)
  })

  it('promotes a matching item from pantryCovered onto items instead of creating a duplicate', () => {
    const covered = makeItem({ id: 20, ingredientId: 262, name: 'Extra Virgin Olive Oil', pantryCovered: true })
    const list: GroceryList = { ...makeList([]), pantryCovered: [covered] }
    const next = applyGroceryOpOptimistically(list, makeOp('grocery.add_manual', { ingredientId: 262 }))
    expect(next.items).toHaveLength(1)
    expect(next.items[0]).toMatchObject({ id: 20, ingredientId: 262, pantryCovered: false })
    expect(next.pantryCovered).toEqual([])
  })
})
