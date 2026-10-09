import { fireEvent, render, screen } from '@testing-library/react'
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

    expect(await screen.findByRole('heading', { name: 'Your pool' })).toBeInTheDocument()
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

    await screen.findByRole('heading', { name: 'Your pool' })
    expect(screen.queryByRole('button', { name: /Pick this week/ })).not.toBeInTheDocument()
  })
})

/**
 * Reported 2026-09-15 as "a Reload button that doesn't do anything". It was
 * calling `load()` correctly; with the request failing persistently the
 * whole clear-retry-fail cycle finished inside one frame, so nothing on
 * screen ever changed and the button read as dead.
 */
describe('Home — the error state acknowledges a retry', () => {
  it('re-requests when tapped, and says so while it is trying', async () => {
    const fetchPlan = vi.spyOn(api, 'fetchPlan').mockRejectedValue(new Error('500'))
    const fetchGrocery = vi.spyOn(api, 'fetchGroceryList').mockRejectedValue(new Error('500'))

    render(<Home onUnauthorized={vi.fn()} />)

    const button = await screen.findByRole('button', { name: 'Try again' })
    expect(fetchPlan).toHaveBeenCalledTimes(1)

    // BOTH have to hang for the in-flight label to be observable:
    // `Promise.all` settles on the first rejection, so one fast failure
    // ends the attempt regardless of what the other is doing.
    const hang = () => new Promise<never>(() => {})
    fetchPlan.mockImplementation(hang)
    fetchGrocery.mockImplementation(hang)
    fireEvent.click(button)

    expect(await screen.findByRole('button', { name: 'Trying…' })).toBeDisabled()
    expect(fetchPlan).toHaveBeenCalledTimes(2)
  })

  it('no longer calls the pool a week', async () => {
    vi.spyOn(api, 'fetchPlan').mockRejectedValue(new Error('500'))
    vi.spyOn(api, 'fetchGroceryList').mockRejectedValue(new Error('500'))

    render(<Home onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/Couldn't load your pool/)).toBeTruthy()
  })

  it('renders cleanly without crashing when plan.freezer is undefined or missing', async () => {
    const partialPlan = { planId: 1, startDate: '2026-08-17', entries: [] } as unknown as PlanType
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(partialPlan)
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(emptyGrocery())

    render(<Home onUnauthorized={vi.fn()} />)

    expect(await screen.findByRole('heading', { name: 'Your pool' })).toBeInTheDocument()
    expect(screen.getByText('Nothing in the freezer or fridge right now.')).toBeInTheDocument()
  })

  it('renders cleanly without crashing when an entry or freezer item has null or empty title', async () => {
    const planWithBlankTitles: PlanType = {
      planId: 1,
      startDate: '2026-08-17',
      entries: [entry({ id: 1, recipeTitle: '', slot: 'dinner' })],
      freezer: [{ recipeId: 200, slug: 'frozen-meal', title: '', expiresAt: null, heroImageKey: null }],
    }
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(planWithBlankTitles)
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(emptyGrocery())

    render(<Home onUnauthorized={vi.fn()} />)

    expect(await screen.findByRole('heading', { name: 'Your pool' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Fridge & freezer/ })).toBeInTheDocument()
  })
})
