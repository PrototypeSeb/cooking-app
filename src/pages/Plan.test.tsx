import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Plan } from './Plan'
import * as api from '../lib/api'
import { shortDateLabel } from '../lib/format'
import type { Plan as PlanType, PlanEntry } from '../lib/api'

/**
 * Rewritten for the Blend redesign (2026-08-18). The suite this replaces
 * tested the seven-day drag-and-drop grid, the day chips, and the "Move to
 * day…" menu — all three retired with day assignment itself, at the user's
 * explicit direction. See Plan.tsx's header.
 *
 * What's covered here is what survived the change and what's new with it:
 * grouping by meal type, remove-with-undo, the cooked toggle (the one
 * control the canvas didn't draw but that `times_cooked` — and therefore
 * the recommender's staleness signal — depends on), and the per-slot add
 * buttons.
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

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Plan — the pool, grouped by meal type', () => {
  it('puts each entry under its own slot section and counts it there', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(
      makePlan([
        entry({ id: 1, recipeTitle: 'Pool Dinner', slot: 'dinner' }),
        entry({ id: 2, recipeTitle: 'Desk Lunch', slot: 'lunch' }),
      ]),
    )

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dinners' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Lunches' })).toBeInTheDocument()
    // One in each, not two in one.
    expect(screen.getAllByText('1 in the pool')).toHaveLength(2)
  })

  it('renders no section at all for a slot with nothing in it', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ slot: 'dinner' })]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByRole('heading', { name: 'Dinners' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Lunches' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Breakfasts' })).not.toBeInTheDocument()
  })

  it('shows the empty state when the pool is completely empty', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/"Add more" above walks you through/)).toBeInTheDocument()
    // The two actions live above the sections, so they're reachable even
    // with nothing in the pool — that's the whole point of moving them.
    expect(screen.getByRole('button', { name: /Add more/ })).toBeInTheDocument()
  })

  it('shows a load error with no plan data, and Reload recovers once the fetch succeeds', async () => {
    const fetchPlan = vi.spyOn(api, 'fetchPlan').mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(makePlan([]))

    render(<Plan onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/Couldn't load your pool/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your pool' })).toBeInTheDocument())
    expect(screen.queryByText(/Couldn't load your pool/)).not.toBeInTheDocument()
    expect(fetchPlan).toHaveBeenCalledTimes(2)
  })
})

describe('Plan — no day assignment anywhere', () => {
  it('renders no day chip on a card, even for an entry that still carries an assignedDate', async () => {
    // A pre-redesign entry with a date on it still exists in the database;
    // the screen must simply not mention it. This is the regression guard
    // for "day assignment is gone" — not a styling assertion.
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ recipeTitle: 'Legacy Dated Meal', assignedDate: '2026-08-18' })]))

    render(<Plan onUnauthorized={vi.fn()} />)

    const row = (await screen.findByText('Legacy Dated Meal')).closest('li') as HTMLElement
    expect(within(row).queryByText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/)).not.toBeInTheDocument()
    expect(within(row).queryByText('Unassigned')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Move to day…' })).not.toBeInTheDocument()
  })
})

describe('Plan — remove and undo', () => {
  it('removing an entry offers Undo, which re-adds it via plan.add_entry', async () => {
    const fetchPlan = vi.spyOn(api, 'fetchPlan')
    // Queued in call order: the initial load, then `load()`'s refetch after
    // a successful remove (genuinely gone server-side now), then the
    // refetch after Undo re-adds it.
    fetchPlan.mockResolvedValueOnce(makePlan([entry({ id: 1, recipeTitle: 'Removable Recipe' })]))
    fetchPlan.mockResolvedValueOnce(makePlan([]))
    fetchPlan.mockResolvedValueOnce(makePlan([entry({ id: 2, recipeTitle: 'Removable Recipe' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Removable Recipe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Take Removable Recipe out of the pool' }))

    expect(submitOp).toHaveBeenCalledWith('plan.remove_entry', { entryId: 1 })

    // The card is gone; a ghost row with Undo takes its place.
    await waitFor(() => expect(screen.queryByText('Removable Recipe')).not.toBeInTheDocument())
    expect(screen.getByText('Removed Removable Recipe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 100, slot: 'dinner', assignedDate: null })
    // The ghost clears immediately on Undo, independent of the refetch.
    await waitFor(() => expect(screen.queryByText('Removed Removable Recipe')).not.toBeInTheDocument())
  })
})

describe('Plan — the cooked toggle', () => {
  it('marks a planned entry cooked', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ id: 7, recipeTitle: 'Tonight Dinner' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Tonight Dinner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Mark Tonight Dinner cooked' }))

    expect(submitOp).toHaveBeenCalledWith('plan.set_status', { entryId: 7, status: 'cooked' })
  })

  it('un-marks an already-cooked entry, so a mis-tap is recoverable', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ id: 7, recipeTitle: 'Already Cooked', status: 'cooked' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Already Cooked')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Mark Already Cooked not cooked yet' }))

    expect(submitOp).toHaveBeenCalledWith('plan.set_status', { entryId: 7, status: 'planned' })
  })
})


/**
 * Session 10 — the pool no longer expires on a UTC week boundary (see
 * grocery/plan-lookup.ts for the incident). These cover the two things
 * that change on this screen as a result: the pool says which pool it is,
 * and ending one is a deliberate, reversible act rather than a clock tick.
 *
 * The undo branch is here rather than in the blend-preview harness because
 * that harness's `fetch` stub returns one fixed plan, so it can render the
 * confirm and the submit but never the empty pool that follows.
 */
describe('Plan — starting a fresh pool', () => {
  it('shows which pool you are looking at', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ recipeTitle: 'Pool Dinner' })]))

    render(<Plan onUnauthorized={vi.fn()} />)

    // Built from the same helper the screen uses: shortDateLabel goes
    // through toLocaleDateString, so "Aug 17" vs "17 Aug" depends on where
    // the suite runs, and a hardcoded string would pass only here.
    expect(await screen.findByText(`Started ${shortDateLabel('2026-08-17')}`)).toBeInTheDocument()
  })

  it('asks before ending a pool, and does nothing if you back out', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ recipeTitle: 'Pool Dinner' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh pool' }))
    expect(screen.getByText('Start a fresh pool?')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(submitOp).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Start a fresh pool' })).toBeInTheDocument()
  })

  it('starts a fresh pool on confirm', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(makePlan([entry({ recipeTitle: 'Pool Dinner' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh pool' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.start_new', {}))
  })

  it('offers a way back to the pool it replaced, naming the date', async () => {
    const fetchPlan = vi
      .spyOn(api, 'fetchPlan')
      .mockResolvedValueOnce(makePlan([entry({ recipeTitle: 'Pool Dinner' })]))
      // What the server returns once `plan.start_new` has been applied.
      .mockResolvedValue({ planId: 2, startDate: '2026-09-14', entries: [], freezer: [] })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh pool' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))

    // The empty pool names the one it replaced rather than reading as loss.
    const undo = await screen.findByRole('button', { name: `Undo — back to the pool from ${shortDateLabel('2026-08-17')}` })

    fireEvent.click(undo)

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.discard_new', { planId: 2 }))
    expect(fetchPlan).toHaveBeenCalled()
  })

  it('keeps the undo available when the discard fails', async () => {
    vi.spyOn(api, 'fetchPlan')
      .mockResolvedValueOnce(makePlan([entry({ recipeTitle: 'Pool Dinner' })]))
      .mockResolvedValue({ planId: 2, startDate: '2026-09-14', entries: [], freezer: [] })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValueOnce(true).mockResolvedValue(false)

    render(<Plan onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Pool Dinner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh pool' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))

    const undoName = `Undo — back to the pool from ${shortDateLabel('2026-08-17')}`
    fireEvent.click(await screen.findByRole('button', { name: undoName }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.discard_new', { planId: 2 }))
    // Still offered: a failed undo that removes its own affordance strands
    // the pool it was meant to bring back.
    expect(await screen.findByRole('button', { name: undoName })).toBeInTheDocument()
  })
})
