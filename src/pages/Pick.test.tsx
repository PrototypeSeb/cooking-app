import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Pick } from './Pick'
import * as api from '../lib/api'
import type { Plan, PickCard, PickOptions, PickResult, RecipeSummary } from '../lib/api'

/**
 * Rewritten for session 9's reorg — Search, Current plan, Narrow it down
 * (six tiles), then three sections — Dinners, Other Meals (lunch +
 * breakfast + snack) and Batch prep — instead of one shared six-card
 * board. The five SLOTS are unchanged; only the grouping is. See
 * Pick.tsx's own header for the fuller history, including the Blend
 * rewrite this replaces bits of (reroll-pins-everything-else is preserved
 * unchanged; what's new is that "everything else" can now span sections).
 *
 * `PickFilterTiles` and `RecipePickerSheet` have their own test files —
 * what's covered here is the integration: that Pick wires their output
 * into real request fields and real state, not their own internals.
 */

// Must match PICK_SESSION_STORAGE_KEY in Pick.tsx.
const PICK_SESSION_KEY = 'cooking-app:pick-session:v5'

function card(overrides: Partial<PickCard> = {}): PickCard {
  return {
    slot: 'dinner',
    recipeId: 1,
    slug: 'card',
    title: 'Card',
    heroImageKey: 'recipes/card',
    mealType: null,
    cuisine: null,
    cookTimeMinutes: null,
    effort: 'low',
    locked: false,
    reasons: [],
    missingComponents: [],
    ...overrides,
  }
}

function makeResult(cards: PickCard[], overrides: Partial<PickResult> = {}): PickResult {
  return { planId: 1, seed: 1, cards, shortfalls: [], breakfasts: [], nudge: null, ...overrides }
}

function makeOptions(overrides: Partial<PickOptions> = {}): PickOptions {
  return { cuisines: [], equipment: [], effortCounts: { low: 0, medium: 0, project: 0 }, ...overrides }
}

function makePlan(entries: Plan['entries'] = []): Plan {
  return { planId: 1, startDate: '2026-09-01', entries, freezer: [] }
}

function recipe(overrides: Partial<RecipeSummary> = {}): RecipeSummary {
  return {
    id: 900,
    slug: 'searched-recipe',
    title: 'Searched Recipe',
    mealType: 'Main',
    cuisine: null,
    cookTimeMinutes: null,
    prepTimeMinutes: null,
    servings: 2,
    attributes: [],
    equipment: [],
    origin: null,
    recipeVerified: false,
    isComponent: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    timesCooked: 0,
    hasRecipe: false,
    heroImageKey: null,
    ingredientSearchBlob: '',
    ...overrides,
  }
}

const cardA = card({ recipeId: 1, slug: 'card-a', title: 'Card A', slot: 'dinner' })
const cardB = card({ recipeId: 2, slug: 'card-b', title: 'Card B', slot: 'dinner' })
const cardC = card({ recipeId: 3, slug: 'card-c', title: 'Card C', slot: 'dinner' })
const cardD = card({ recipeId: 4, slug: 'card-d', title: 'Card D', slot: 'dinner' })
const cardE = card({ recipeId: 5, slug: 'card-e', title: 'Card E', slot: 'dinner' })
const lunchCard = card({ recipeId: 20, slug: 'lunch-card', title: 'Lunch Card', slot: 'lunch' })

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Mounts Pick and waits for the suggestions it builds for itself on
 * arrival. Mocks every read this screen now makes (options, the board,
 * the plan for "Current plan", and pantry snacks) so no real fetch runs. */
async function renderBoard(
  cards: PickCard[] = [cardA, cardB, cardC, cardD],
  options = makeOptions(),
  extra: { plan?: Plan; recipes?: RecipeSummary[]; result?: Partial<PickResult> } = {},
) {
  vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(options)
  const requestPick = vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult(cards, extra.result))
  vi.spyOn(api, 'fetchPlan').mockResolvedValue(extra.plan ?? makePlan())
  vi.spyOn(api, 'fetchRecipes').mockResolvedValue(extra.recipes ?? [])

  const view = render(<Pick onUnauthorized={vi.fn()} />)

  expect(await screen.findByText(cards[0]?.title ?? 'Nothing matches')).toBeInTheDocument()
  return Object.assign(requestPick, { unmountView: view.unmount })
}

describe('Pick — the suggestions build themselves on arrival', () => {
  it('requests suggestions on arrival, with no "show me options" step', async () => {
    const requestPick = await renderBoard()

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card D')).toBeInTheDocument()
  })

  it('asks for the default per-section counts across every slot when nothing narrows it', async () => {
    const requestPick = await renderBoard()

    const request = requestPick.mock.calls[0][0]
    expect(request.dinners).toBe(6)
    expect(request.lunches).toBe(4)
    expect(request.breakfasts).toBe(3)
    expect(request.snacks).toBe(4)
    expect(request.batchPrep).toBe(2)
    expect(request.maxCookTime).toBeNull()
  })

  it('does not flash "Nothing matches" before the initial pick response resolves', async () => {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'requestPick').mockImplementation(() => new Promise(() => {}))
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan())
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<Pick onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Finding suggestions…')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument()
  })

  it('says so within the section when nothing matches, not by blanking the whole page', async () => {
    await renderBoard([cardA])
    const requestPick = vi.mocked(api.requestPick)
    requestPick.mockResolvedValueOnce(makeResult([]))

    fireEvent.click(screen.getByRole('button', { name: 'Meal Type' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dinner' }))

    expect(await screen.findByText(/Nothing matches/)).toBeInTheDocument()
  })
})

describe('Pick — the page order', () => {
  it('renders Search, then Current plan, then Narrow it down, ahead of any slot section', async () => {
    await renderBoard([cardA])

    const headingTexts = screen.getAllByRole('heading').map((h) => h.textContent)
    expect(screen.getByText('SEARCH')).toBeInTheDocument()
    expect(headingTexts.indexOf('Current plan')).toBeGreaterThan(-1)
    expect(headingTexts.indexOf('Current plan')).toBeLessThan(headingTexts.indexOf('Suggestions'))
  })

  it('renders Suggestions, then Batch prep', async () => {
    const batchCard = card({ recipeId: 99, slug: 'batch-card', title: 'Batch Card', slot: 'batch_prep' })
    await renderBoard([cardA, lunchCard, batchCard], makeOptions(), {
      result: { breakfasts: [{ recipeId: 50, slug: 'oats', title: 'Oats', heroImageKey: null, cookTimeMinutes: 5 }] },
    })

    const headingTexts = screen.getAllByRole('heading').map((h) => h.textContent)
    const order = ['Suggestions', 'Batch prep'].map((h) => headingTexts.indexOf(h))
    expect(order[0]).toBeGreaterThanOrEqual(0)
    expect(order[0]).toBeLessThan(order[1])
    // The previous individual slot headings are not rendered
    expect(headingTexts).not.toContain('Dinners')
    expect(headingTexts).not.toContain('Other Meals')
    expect(headingTexts).not.toContain('Lunches')
    expect(headingTexts).not.toContain('Breakfasts')
    expect(headingTexts).not.toContain('Snacks & Extras')
  })

  it('puts a dinner, lunch, a breakfast rotation and a snack all inside Suggestions', async () => {
    const snackCard = card({ recipeId: 70, slug: 'trail-mix', title: 'Trail Mix', slot: 'snack' })
    await renderBoard([cardA, lunchCard, snackCard], makeOptions(), {
      result: { breakfasts: [{ recipeId: 50, slug: 'oats', title: 'Oats', heroImageKey: null, cookTimeMinutes: 5 }] },
    })

    const suggestions = screen.getByRole('heading', { name: 'Suggestions' }).closest('section') as HTMLElement
    expect(within(suggestions).getByText('Card A')).toBeInTheDocument()
    expect(within(suggestions).getByText('Lunch Card')).toBeInTheDocument()
    expect(within(suggestions).getByText('Trail Mix')).toBeInTheDocument()
    expect(within(suggestions).getByText('Oats')).toBeInTheDocument()
  })
})

describe('Pick — reroll keeps every other card in place, across sections', () => {
  it('pins the other cards (even a different slot) and excludes only the rerolled one', async () => {
    const requestPick = await renderBoard([cardA, cardB, lunchCard])

    requestPick.mockResolvedValueOnce(makeResult([cardA, cardC, lunchCard]))
    fireEvent.click(screen.getByRole('button', { name: 'Swap this suggestion — Card B' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))

    const secondCallRequest = requestPick.mock.calls[1][0]
    expect(secondCallRequest.exclude).toEqual([2]) // Card B's recipeId
    expect(secondCallRequest.locked).toEqual(
      expect.arrayContaining([
        { slot: 'dinner', recipeId: 1 }, // Card A
        { slot: 'lunch', recipeId: 20 }, // the lunch card, a different section entirely
      ]),
    )
    expect(secondCallRequest.locked).toHaveLength(2)
  })

  it('a section reroll pins every card outside that section and excludes only that section\'s own cards', async () => {
    const batchCard = card({ recipeId: 99, slug: 'batch-card', title: 'Batch Card', slot: 'batch_prep' })
    const requestPick = await renderBoard([cardA, cardB, batchCard])

    requestPick.mockResolvedValueOnce(makeResult([cardC, cardD, batchCard]))
    fireEvent.click(screen.getByRole('button', { name: 'Reroll suggestions' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    const request = requestPick.mock.calls[1][0]
    expect(request.exclude).toEqual(expect.arrayContaining([1, 2]))
    expect(request.locked).toEqual([{ slot: 'batch_prep', recipeId: 99 }])
  })

  it('reroll-all pins nothing, so every section can change', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([cardE]))
    fireEvent.click(screen.getByRole('button', { name: /Reroll all/ }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].locked).toEqual([])
  })
})

describe('Pick — adding a card to the plan', () => {
  it('writes plan.add_entry for that one card and marks it added', async () => {
    await renderBoard([cardA, cardB])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getAllByRole('button', { name: 'Add to plan' })[0])

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 1, slot: 'dinner', assignedDate: null }))
    expect(await screen.findByRole('button', { name: 'In the plan' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add to plan' })).toHaveLength(1)
  })

  it('an added card immediately shows up in "Current plan" without waiting on a plan refetch', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }))

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    // fetchPlan was mocked to return an empty plan and is never re-called —
    // this only appears via the local overlay.
    expect(screen.getByRole('heading', { name: 'Current plan' })).toBeInTheDocument()
    expect(screen.getAllByText('Card A').length).toBeGreaterThan(1)
  })

  it('leaves the card alone when the write fails, rather than lying about it', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)

    fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }))

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Add to plan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'In the plan' })).not.toBeInTheDocument()
  })
})

describe('Pick — Current plan overlays the fetched plan', () => {
  it('shows entries already in the fetched plan', async () => {
    await renderBoard([cardA], makeOptions(), {
      plan: makePlan([
        {
          id: 10,
          recipeId: 300,
          recipeSlug: 'existing',
          recipeTitle: 'Existing Dinner',
          heroImageKey: null,
          mealType: 'Main',
          cuisine: null,
          cookTimeMinutes: null,
          isComponent: false,
          assignedDate: null,
          slot: 'dinner',
          status: 'planned',
          autoAdded: false,
          warnings: [],
        },
      ]),
    })

    expect(await screen.findByText('Existing Dinner')).toBeInTheDocument()
  })
})

describe('Pick — Search adds a recipe with its inferred slot', () => {
  it('checking a search result writes plan.add_entry and surfaces it in Current plan', async () => {
    await renderBoard([cardA], makeOptions(), { recipes: [recipe({ id: 77, title: 'Weeknight Tacos', mealType: 'Main' })] })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    // Search shows nothing until a query is typed (2026-09-10) — the
    // "Recently added" fallback it used to lean on is gone.
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'taco' } })
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Weeknight Tacos' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 77, slot: 'dinner', assignedDate: null }))
    expect(await screen.findAllByText('Weeknight Tacos')).not.toHaveLength(0)
  })
})

describe('Pick — the filter tiles map to real request fields', () => {
  it('a cuisine chip goes through as `cuisines`', async () => {
    const requestPick = await renderBoard([cardA], makeOptions({ cuisines: [{ name: 'Thai', count: 12 }] }))

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Cuisine' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thai' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].cuisines).toEqual(['Thai'])
  })

  it('a time chip goes through as `maxCookTime`', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    fireEvent.click(screen.getByRole('button', { name: '≤ 30 min' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].maxCookTime).toBe(30)
  })

  it('selecting one meal type narrows to just that section\'s own count, zeroing the rest', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([lunchCard]))
    fireEvent.click(screen.getByRole('button', { name: 'Meal Type' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    const request = requestPick.mock.calls[1][0]
    expect(request.lunches).toBe(4)
    expect(request.dinners).toBe(0)
    expect(request.breakfasts).toBe(0)
    expect(request.snacks).toBe(0)
    expect(request.batchPrep).toBe(0)
  })

  it('selecting a dish style (Soup) sends mealTypes and auto-scopes to compatible slots (Dinner/Lunch)', async () => {
    const requestPick = await renderBoard(
      [cardA],
      makeOptions({
        mealTypes: [
          { name: 'Soup', count: 11 },
          { name: 'Pasta/Noodle', count: 22 },
        ],
      }),
    )

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Meal Type' }))
    fireEvent.click(screen.getByRole('button', { name: /Soup/ }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    const request = requestPick.mock.calls[1][0]
    expect(request.mealTypes).toEqual(['Soup'])
    expect(request.dinners).toBe(6)
    expect(request.lunches).toBe(4)
    expect(request.breakfasts).toBe(0)
    expect(request.snacks).toBe(0)
    expect(request.batchPrep).toBe(0)
  })

  it('clearing the filters resets every one of the six facets in a single request', async () => {
    const requestPick = await renderBoard([cardA], makeOptions({ cuisines: [{ name: 'Thai', count: 12 }] }))

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Cuisine' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thai' }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))

    requestPick.mockResolvedValueOnce(makeResult([cardC]))
    fireEvent.click(screen.getByRole('button', { name: /Clear 1 filter/ }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(3))

    const request = requestPick.mock.calls[2][0]
    expect(request.cuisines).toEqual([])
    expect(request.maxCookTime).toBeNull()
    expect(request.dinners).toBe(6)
  })
})

describe('Pick — Breakfasts section', () => {
  it('shows the standing rotation as read-only pills above the suggestions', async () => {
    await renderBoard([cardA], makeOptions(), {
      result: { breakfasts: [{ recipeId: 50, slug: 'oats', title: 'Overnight Oats', heroImageKey: null, cookTimeMinutes: 5 }] },
    })

    expect(await screen.findByText('Overnight Oats')).toBeInTheDocument()
    expect(screen.getByText('From your standing rotation.')).toBeInTheDocument()
  })

  it('the §6.4.1 nudge defers its plan.add_entry write to Done, not the moment it\'s accepted', async () => {
    await renderBoard([cardA], makeOptions(), {
      result: { nudge: { recipeId: 60, slug: 'new-thing', title: 'Something New', heroImageKey: null, cookTimeMinutes: 10 } },
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getByRole('button', { name: 'Add it' }))
    expect(submitOp).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Done —/ }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 60, slot: 'breakfast', assignedDate: null }))
    expect(submitOp).toHaveBeenCalledWith('breakfast.resolve_suggestion', { recipeId: 60, outcome: 'accepted' })
  })
})

describe('Pick — Suggestions still writes each card to its own real slot', () => {
  // The merge is presentational only. If a snack card ever started writing
  // `slot: 'other'` (or a lunch's slot) the pool would stop being able to
  // group itself, and Home's three buckets would be built on a lie.
  it('a recipe card in the snack slot still fires plan.add_entry with slot snack', async () => {
    const snackCard = card({ recipeId: 70, slug: 'trail-mix-recipe', title: 'Snack Recipe', slot: 'snack' })
    await renderBoard([cardA, snackCard])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    const suggestions = screen.getByRole('heading', { name: 'Suggestions' }).closest('section') as HTMLElement
    fireEvent.click(within(suggestions).getAllByRole('button', { name: 'Add to plan' })[1])

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 70, slot: 'snack', assignedDate: null }))
  })

  it('still asks the server for each slot separately', async () => {
    const requestPick = await renderBoard()
    const request = requestPick.mock.calls[0][0]
    expect(request.lunches).toBe(4)
    expect(request.breakfasts).toBe(3)
    expect(request.snacks).toBe(4)
  })

  it('rerolling Suggestions pins batch prep and excludes all recommendation cards', async () => {
    const snackCard = card({ recipeId: 70, slug: 'trail-mix', title: 'Trail Mix', slot: 'snack' })
    const batchCard = card({ recipeId: 99, slug: 'batch-card', title: 'Batch Card', slot: 'batch_prep' })
    const requestPick = await renderBoard([cardA, lunchCard, snackCard, batchCard])

    requestPick.mockResolvedValueOnce(makeResult([cardA, batchCard]))
    fireEvent.click(screen.getByRole('button', { name: 'Reroll suggestions' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    const request = requestPick.mock.calls[1][0]
    expect(request.locked).toEqual([{ slot: 'batch_prep', recipeId: batchCard.recipeId }])
    expect(request.exclude).toEqual(expect.arrayContaining([cardA.recipeId, lunchCard.recipeId, snackCard.recipeId]))
  })
})

describe('Pick — batch prep shows what the pool already requires', () => {
  // Asked for directly: "if I selected Blackstone Souvlaki Plate, I want to
  // see the shawarma marinated chicken in that section."
  const component = {
    recipeId: 204,
    slug: 'shawarma-chicken',
    title: 'Shawarma-Spiced Chicken',
    keepsDays: null,
    heroImageKey: null,
    forMeals: ['Blackstone Chicken Shawarma Plate'],
    alreadyPlanned: false,
  }

  it('lists a required component under Batch prep, naming the meal that wants it', async () => {
    await renderBoard([cardA], makeOptions(), { plan: { ...makePlan(), requiredComponents: [component] } })

    const batch = (await screen.findByRole('heading', { name: 'Batch prep' })).closest('section') as HTMLElement
    expect(within(batch).getByText('Shawarma-Spiced Chicken')).toBeInTheDocument()
    expect(within(batch).getByText(/Blackstone Chicken Shawarma Plate/)).toBeInTheDocument()
  })

  it('adds it to batch prep with autoAdded, the same shape AddToPlanSheet uses', async () => {
    await renderBoard([cardA], makeOptions(), { plan: { ...makePlan(), requiredComponents: [component] } })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Shawarma-Spiced Chicken to batch prep' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('plan.add_entry', {
        recipeId: 204,
        slot: 'batch_prep',
        assignedDate: null,
        autoAdded: true,
      }),
    )
  })

  it('keeps an already-planned component visible rather than hiding it', async () => {
    // Seeing that the week's one requirement is already covered is the
    // answer to "do I need to prep anything else?" — filtering it out
    // would remove the reassurance the list exists to give.
    await renderBoard([cardA], makeOptions(), {
      plan: { ...makePlan(), requiredComponents: [{ ...component, alreadyPlanned: true }] },
    })

    expect(await screen.findByText('Shawarma-Spiced Chicken')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Shawarma-Spiced Chicken is already in batch prep' })).toBeDisabled()
  })
})

describe('Pick — the one-off grocery search at the bottom', () => {
  it('adds a found ingredient to the grocery list without touching the plan', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([
      { id: 500, name: 'Tortilla Chips', defaultStore: null, groceryLocation: [], neverPurchase: false },
    ])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 'tort' } })
    fireEvent.click(await screen.findByText('Tortilla Chips'))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('grocery.add_manual', { listId: null, ingredientId: 500 }))
    expect(submitOp).not.toHaveBeenCalledWith('plan.add_entry', expect.anything())
  })
})

describe('Pick — session persistence across unmount/remount', () => {
  it('restores the board after unmount/remount without asking the server again', async () => {
    const requestPick = await renderBoard([cardA, cardB])
    const callsBeforeRemount = requestPick.mock.calls.length
    expect(sessionStorage.getItem(PICK_SESSION_KEY)).not.toBeNull()

    requestPick.unmountView()

    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan())
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
    render(<Pick onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card B')).toBeInTheDocument()
    expect(requestPick.mock.calls.length).toBe(callsBeforeRemount)
  })

  it('a restored session does not come back stuck busy', async () => {
    await renderBoard([cardA])

    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument()
    expect(screen.getByText('1 suggested')).toBeInTheDocument()
  })

  it('finishing clears the persisted session so the board cannot be added twice', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }))
    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /Done —/ }))

    await waitFor(() => expect(sessionStorage.getItem(PICK_SESSION_KEY)).toBeNull())
  })

  it('falls back to defaults when the stored session is corrupt', async () => {
    sessionStorage.setItem(PICK_SESSION_KEY, '{not valid json')
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'requestPick').mockResolvedValue(makeResult([cardA]))
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan())
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    expect(() => render(<Pick onUnauthorized={vi.fn()} />)).not.toThrow()
    expect(await screen.findByText('Card A')).toBeInTheDocument()
  })
})
