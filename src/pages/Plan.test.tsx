import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Plan } from './Plan'
import * as api from '../lib/api'
import { currentWeekDates } from '../lib/format'
import type { Plan as PlanType, PlanEntry } from '../lib/api'

function entry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 1,
    recipeId: 100,
    recipeSlug: 'test-recipe',
    recipeTitle: 'Test Recipe',
    heroImageKey: null,
    mealType: 'Main',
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
  return { planId: 1, startDate: currentWeekDates()[0], entries, freezer: [] }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Plan — pool vs. day-grid layout', () => {
  it('renders unassigned entries in the pool and assigned entries under their day', async () => {
    const dates = currentWeekDates()
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(
      makePlan([
        entry({ id: 1, recipeTitle: 'Pool Dinner', assignedDate: null }),
        entry({ id: 2, recipeTitle: 'Tuesday Dinner', assignedDate: dates[1] }),
      ]),
    )

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()
    expect(screen.getByText('Tuesday Dinner')).toBeInTheDocument()
    // The pool heading counts only unassigned entries.
    expect(screen.getByText('Unassigned (1)')).toBeInTheDocument()
  })

  it('shows "Nothing here yet." for an empty pool and empty days', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([]))

    render(<Plan onUnauthorized={vi.fn()} />)

    await waitFor(() => expect(screen.getByText('Plan')).toBeInTheDocument())
    // Pool section + 7 day sections, all empty.
    expect(screen.getAllByText('Nothing here yet.')).toHaveLength(8)
  })

  it('shows a load error with no plan data, and Reload recovers once the fetch succeeds', async () => {
    const fetchPlan = vi.spyOn(api, 'fetchPlan').mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(makePlan([]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/Couldn't load your plan/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await waitFor(() => expect(screen.getByText('Plan')).toBeInTheDocument())
    expect(screen.queryByText(/Couldn't load your plan/)).not.toBeInTheDocument()
    expect(fetchPlan).toHaveBeenCalledTimes(2)
  })
})

describe('Plan — day chip suppression', () => {
  it('does not render an "Unassigned" chip on a pool card (the section label already says it)', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ id: 1, recipeTitle: 'Pool Dinner', assignedDate: null })]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()
    expect(screen.getByText('Unassigned (1)')).toBeInTheDocument() // the section label
    expect(screen.queryByText('Unassigned', { selector: 'span' })).not.toBeInTheDocument()
  })

  it('does not render a day-abbreviation chip on an assigned card (the day column already says it)', async () => {
    const dates = currentWeekDates()
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ id: 1, recipeTitle: 'Monday Dinner', assignedDate: dates[0] })]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Monday Dinner')).toBeInTheDocument()
    // Scoped to the card itself (not the page) so this doesn't depend on
    // whether "today" happens to also be this day — the day column's own
    // heading lives outside this element regardless.
    const card = screen.getByText('Monday Dinner').closest('.relative') as HTMLElement
    expect(within(card).queryByText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/)).not.toBeInTheDocument()
  })
})

describe('Plan — remove and undo', () => {
  it('removing an entry offers Undo, which re-adds it via plan.add_entry', async () => {
    const dates = currentWeekDates()
    const fetchPlan = vi.spyOn(api, 'fetchPlan')
    // Queued in call order: the initial load, then `load()`'s refetch after
    // a successful remove (genuinely gone server-side now), then the
    // refetch after Undo re-adds it.
    fetchPlan.mockResolvedValueOnce(makePlan([entry({ id: 1, recipeTitle: 'Removable Recipe', assignedDate: dates[0] })]))
    fetchPlan.mockResolvedValueOnce(makePlan([]))
    fetchPlan.mockResolvedValueOnce(makePlan([entry({ id: 2, recipeTitle: 'Removable Recipe', assignedDate: dates[0] })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Removable Recipe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove from plan' }))

    expect(submitOp).toHaveBeenCalledWith('plan.remove_entry', { entryId: 1 })

    // The card is gone; a ghost row with Undo takes its place.
    await waitFor(() => expect(screen.queryByText('Removable Recipe')).not.toBeInTheDocument())
    expect(screen.getByText('Removed Removable Recipe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 100, slot: 'dinner', assignedDate: dates[0] })
    // The ghost clears immediately on Undo, independent of the refetch.
    await waitFor(() => expect(screen.queryByText('Removed Removable Recipe')).not.toBeInTheDocument())
  })
})

describe('Plan — moving an entry without drag (the accessible path)', () => {
  it('the "Move to day…" menu calls plan.move_entry with the chosen date', async () => {
    const dates = currentWeekDates()
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ id: 1, recipeTitle: 'Movable Recipe', assignedDate: null })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Movable Recipe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move to day…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }))

    expect(submitOp).toHaveBeenCalledWith('plan.move_entry', { entryId: 1, assignedDate: dates[0] })
  })
})

describe('Plan — quick add', () => {
  it('opens the recipe picker for the chosen slot', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([]))
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<Plan onUnauthorized={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Plan')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '+ Lunch' }))

    expect(await screen.findByText('Add a recipe')).toBeInTheDocument()
  })
})
