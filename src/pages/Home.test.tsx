import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Home } from './Home'
import * as api from '../lib/api'
import type { GroceryList, Plan as PlanType, PlanEntry } from '../lib/api'

/**
 * Home's pool section is the part of Blend draft 3 that changed shape most,
 * and the bucket switch is the piece carrying the load: it's what makes a
 * flat list viable where a grid of artwork tiles was pushing the grocery
 * card below the fold. These cover the bucketing rules (including the
 * "everything that isn't dinner or batch prep" catch-all, which is easy to
 * get wrong) and the cap.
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

describe('Home — the pool bucket switch', () => {
  it('opens on Dinners, showing dinners and nothing else', async () => {
    mount([
      entry({ id: 1, recipeTitle: 'A Dinner', slot: 'dinner' }),
      entry({ id: 2, recipeTitle: 'A Lunch', slot: 'lunch' }),
      entry({ id: 3, recipeTitle: 'A Batch', slot: 'batch_prep' }),
    ])

    expect(await screen.findByText('A Dinner')).toBeInTheDocument()
    expect(screen.queryByText('A Lunch')).not.toBeInTheDocument()
    expect(screen.queryByText('A Batch')).not.toBeInTheDocument()
  })

  it('sweeps breakfast AND lunch into "Other Meals" — the catch-all, not a lunch bucket', async () => {
    mount([
      entry({ id: 1, recipeTitle: 'A Lunch', slot: 'lunch' }),
      entry({ id: 2, recipeTitle: 'A Breakfast', slot: 'breakfast' }),
    ])
    await screen.findByRole('heading', { name: "This week's pool" })

    fireEvent.click(screen.getByRole('button', { name: 'Other Meals' }))

    expect(await screen.findByText('A Lunch')).toBeInTheDocument()
    expect(screen.getByText('A Breakfast')).toBeInTheDocument()
  })

  it('puts batch prep in its own bucket', async () => {
    mount([entry({ id: 1, recipeTitle: 'A Batch', slot: 'batch_prep' })])
    await screen.findByRole('heading', { name: "This week's pool" })

    fireEvent.click(screen.getByRole('button', { name: 'Batch Prep' }))

    expect(await screen.findByText('A Batch')).toBeInTheDocument()
  })

  it('says which bucket is empty rather than looking broken', async () => {
    mount([entry({ id: 1, recipeTitle: 'A Dinner', slot: 'dinner' })])
    await screen.findByText('A Dinner')

    fireEvent.click(screen.getByRole('button', { name: 'Batch Prep' }))

    expect(await screen.findByText(/Nothing in this bucket yet/)).toBeInTheDocument()
  })

  it('caps the list and offers the rest via the pool screen', async () => {
    // Eight dinners against a limit of six.
    mount(Array.from({ length: 8 }, (_, i) => entry({ id: i + 1, recipeTitle: `Dinner ${i + 1}`, slot: 'dinner' })))

    expect(await screen.findByText('Dinner 1')).toBeInTheDocument()
    expect(screen.getByText('Dinner 6')).toBeInTheDocument()
    expect(screen.queryByText('Dinner 7')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /2 more in the pool/ })).toBeInTheDocument()
  })

  it('does not offer "more" when everything already fits', async () => {
    mount([entry({ id: 1, recipeTitle: 'Only Dinner', slot: 'dinner' })])

    expect(await screen.findByText('Only Dinner')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /more in the pool/ })).not.toBeInTheDocument()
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
