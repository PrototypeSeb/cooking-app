import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewPlanPrompt } from './NewPlanPrompt'
import * as api from '../lib/api'
import type { Plan, PlanEntry } from '../lib/api'

/**
 * The guard between "New meal plan" and the planner. Two behaviours carry
 * the whole point of the component: it must not ask when there is nothing
 * to clear, and it must not clear anything the user didn't ask it to.
 */

function entry(over: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 1,
    recipeId: 1,
    recipeSlug: 'a',
    recipeTitle: 'A',
    heroImageKey: null,
    mealType: null,
    cuisine: null,
    cookTimeMinutes: null,
    isComponent: false,
    assignedDate: null,
    slot: 'dinner',
    status: 'planned',
    autoAdded: false,
    warnings: [],
    ...over,
  }
}

function plan(entries: PlanEntry[]): Plan {
  return { planId: 1, startDate: '2026-09-07', entries, freezer: [] }
}

afterEach(() => {
  vi.restoreAllMocks()
  window.history.pushState(null, '', '/home')
})

describe('NewPlanPrompt', () => {
  it('skips the question entirely and goes to the planner when the pool is empty', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([]))
    const onClose = vi.fn()
    render(<NewPlanPrompt onClose={onClose} />)

    await waitFor(() => expect(window.location.pathname).toBe('/pick'))
    expect(onClose).toHaveBeenCalled()
    expect(screen.queryByText('Start fresh?')).toBeNull()
  })

  it('asks, naming how many meals are in the pool', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([entry(), entry({ id: 2, recipeId: 2 })]))
    render(<NewPlanPrompt onClose={vi.fn()} />)

    expect(await screen.findByText('Start fresh?')).toBeInTheDocument()
    expect(screen.getByText(/2 meals/)).toBeInTheDocument()
  })

  it('does not count a skipped entry as something to clear', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([entry({ status: 'skipped' })]))
    const onClose = vi.fn()
    render(<NewPlanPrompt onClose={onClose} />)

    await waitFor(() => expect(window.location.pathname).toBe('/pick'))
    expect(onClose).toHaveBeenCalled()
  })

  it('"Add to what\'s there" starts nothing and rebuilds nothing', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([entry()]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const rebuild = vi.spyOn(api, 'rebuildGroceryList')
    render(<NewPlanPrompt onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: "Add to what's there" }))

    await waitFor(() => expect(window.location.pathname).toBe('/pick'))
    expect(submitOp).not.toHaveBeenCalled()
    expect(rebuild).not.toHaveBeenCalled()
  })

  it('"Start a fresh pool" fires plan.start_new and rebuilds by default', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([entry()]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const rebuild = vi.spyOn(api, 'rebuildGroceryList').mockResolvedValue(undefined as never)
    render(<NewPlanPrompt onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Start a fresh pool' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.start_new', {}))
    expect(rebuild).toHaveBeenCalled()
  })

  it('respects clearing the rebuild checkbox — the one irreversible half stays opt-out', async () => {
    vi.spyOn(api, 'fetchPlan').mockResolvedValue(plan([entry()]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const rebuild = vi.spyOn(api, 'rebuildGroceryList').mockResolvedValue(undefined as never)
    render(<NewPlanPrompt onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh pool' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('plan.start_new', {}))
    expect(rebuild).not.toHaveBeenCalled()
  })

  it('falls back to the old straight-to-planner behaviour when the plan cannot be read', async () => {
    // Offline, or the read failed. Guessing at the pool size would be
    // worse than not asking.
    vi.spyOn(api, 'fetchPlan').mockRejectedValue(new Error('offline'))
    render(<NewPlanPrompt onClose={vi.fn()} />)

    await waitFor(() => expect(window.location.pathname).toBe('/pick'))
  })
})
