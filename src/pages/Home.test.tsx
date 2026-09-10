import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Home } from './Home'
import * as api from '../lib/api'
import type { GroceryList, Plan as PlanType, PlanEntry } from '../lib/api'

/**
 * The exhaustive bucket-switch coverage (dinners-only default, the
 * breakfast/lunch/snack catch-all, the cap, the empty-bucket message) moved
 * to `components/PoolBucketList.test.tsx` with session 9's extraction —
 * see that component's own header. What's left here is Home-specific:
 * that it wires the fetched plan into the pool section at all, and the
 * two removed-feature regression guards.
 */

function entry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 1,
    recipeId: 100,
    recipeSlug: 'test-recipe',
    recipeTitle: 'Test Recipe',
    heroImageKey: null,
    mealType: 'Main',
    cuisine: 'Thai',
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

function makePlan(entries: PlanEntry[]): PlanType {
  return { planId: 1, startDate: '2026-08-17', entries, freezer: [] }
}

function emptyGrocery(): GroceryList {
  return { listId: 1, planId: 1, completedAt: null, items: [], staples: [] }
}

function mount(entries: PlanEntry[]) {
  vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan(entries))
  vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(emptyGrocery())
  render(<Home onUnauthorized={vi.fn()} />)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Home — the pool section', () => {
  it('renders the fetched plan entries under "This week\'s pool"', async () => {
    mount([entry({ id: 1, recipeTitle: 'A Dinner', slot: 'dinner' })])

    expect(await screen.findByRole('heading', { name: "This week's pool" })).toBeInTheDocument()
    expect(screen.getByText('A Dinner')).toBeInTheDocument()
  })
})

describe('Home — what the redesign removed', () => {
  it('has no "Tonight" callout, even for an entry still carrying a date', async () => {
    mount([entry({ id: 1, recipeTitle: 'Dated Meal', assignedDate: '2026-08-18' })])

    expect(await screen.findByText('Dated Meal')).toBeInTheDocument()
    expect(screen.queryByText(/^Tonight$/)).not.toBeInTheDocument()
  })

  it('has no "Pick this week\'s meals" button — that moved to the + menu', async () => {
    mount([entry()])

    await screen.findByRole('heading', { name: "This week's pool" })
    expect(screen.queryByRole('button', { name: /Pick this week/ })).not.toBeInTheDocument()
  })
})
