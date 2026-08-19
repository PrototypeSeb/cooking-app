import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Pick } from './Pick'
import * as api from '../lib/api'
import type { PickCard, PickOptions, PickResult } from '../lib/api'

/**
 * Rewritten for the Blend redesign (2026-08-18).
 *
 * The suite this replaces was built almost entirely around Keep vs. the
 * reroll pin list — a real shipped bug where writing a reroll's call-time
 * pin list into the state that drove the "Kept" badge made every untouched
 * card light up as kept after one swap. Blend has no keep concept: a card
 * is either added to the pool or it isn't, and the pin list is never
 * stored. That bug is now structurally impossible rather than merely
 * fixed, so those tests are retired.
 *
 * What replaces them is the guarantee underneath the bug, which still very
 * much matters and is still worth pinning down: a single-card reroll must
 * pin every other card on the board and exclude only the rejected one, so
 * exactly one position changes. Plus the board's own new behaviour —
 * auto-building on arrival, per-card add, and the filter rows mapping to
 * real request fields.
 */

// Must match PICK_SESSION_STORAGE_KEY in Pick.tsx.
const PICK_SESSION_KEY = 'cooking-app:pick-session:v2'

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

function makeResult(cards: PickCard[]): PickResult {
  return { planId: 1, seed: 1, cards, shortfalls: [], breakfasts: [], nudge: null }
}

function makeOptions(overrides: Partial<PickOptions> = {}): PickOptions {
  return { cuisines: [], equipment: [], effortCounts: { low: 0, medium: 0, project: 0 }, ...overrides }
}

const cardA = card({ recipeId: 1, slug: 'card-a', title: 'Card A' })
const cardB = card({ recipeId: 2, slug: 'card-b', title: 'Card B' })
const cardC = card({ recipeId: 3, slug: 'card-c', title: 'Card C' })
const cardD = card({ recipeId: 4, slug: 'card-d', title: 'Card D' })
const cardE = card({ recipeId: 5, slug: 'card-e', title: 'Card E' })

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** Mounts Pick and waits for the board it builds for itself on arrival. */
async function renderBoard(cards: PickCard[] = [cardA, cardB, cardC, cardD], options = makeOptions()) {
  vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(options)
  const requestPick = vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult(cards))

  const view = render(<Pick onUnauthorized={vi.fn()} />)

  expect(await screen.findByText(cards[0].title)).toBeInTheDocument()
  return Object.assign(requestPick, { unmountView: view.unmount })
}

describe('Pick — the board builds itself', () => {
  it('requests a board on arrival, with no "show me options" step', async () => {
    const requestPick = await renderBoard()

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card D')).toBeInTheDocument()
    expect(screen.getByText('4 on the board')).toBeInTheDocument()
  })

  it('asks for the §6.4 default slot mix when no meal-type chip is selected', async () => {
    const requestPick = await renderBoard()

    const request = requestPick.mock.calls[0][0]
    expect(request.dinners).toBe(4)
    expect(request.lunches).toBe(2)
    expect(request.batchPrep).toBe(1)
    expect(request.maxCookTime).toBeNull()
  })

  it('says so plainly when nothing matches the filters', async () => {
    await renderBoard([cardA])
    const requestPick = vi.mocked(api.requestPick)
    requestPick.mockResolvedValueOnce(makeResult([]))

    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }))

    expect(await screen.findByText('Nothing matches all of that.')).toBeInTheDocument()
  })
})

describe('Pick — reroll keeps every other card in place', () => {
  it('pins the other cards and excludes only the rerolled one — the guarantee under the old Keep bug', async () => {
    const requestPick = await renderBoard()

    requestPick.mockResolvedValueOnce(makeResult([cardA, cardC, cardD, cardE]))
    fireEvent.click(screen.getByRole('button', { name: 'Swap this suggestion — Card B' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))

    const secondCallRequest = requestPick.mock.calls[1][0]
    expect(secondCallRequest.exclude).toEqual([2]) // Card B's recipeId
    expect(secondCallRequest.locked).toEqual(
      expect.arrayContaining([
        { slot: 'dinner', recipeId: 1 }, // Card A
        { slot: 'dinner', recipeId: 3 }, // Card C
        { slot: 'dinner', recipeId: 4 }, // Card D
      ]),
    )
    expect(secondCallRequest.locked).toHaveLength(3)
  })

  it('replaces only the rerolled card on screen', async () => {
    const requestPick = await renderBoard()

    requestPick.mockResolvedValueOnce(makeResult([cardA, cardC, cardD, cardE]))
    fireEvent.click(screen.getByRole('button', { name: 'Swap this suggestion — Card B' }))

    await screen.findByText('Card E')
    expect(screen.queryByText('Card B')).not.toBeInTheDocument()
    expect(screen.getByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card C')).toBeInTheDocument()
    expect(screen.getByText('Card D')).toBeInTheDocument()
  })

  it('reroll-all pins nothing, so the whole board can change', async () => {
    const requestPick = await renderBoard()

    requestPick.mockResolvedValueOnce(makeResult([cardE]))
    fireEvent.click(screen.getByRole('button', { name: /Reroll all/ }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].locked).toEqual([])
  })
})

describe('Pick — adding a card to the pool', () => {
  it('writes plan.add_entry for that one card and marks it added', async () => {
    await renderBoard([cardA, cardB])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getAllByRole('button', { name: 'Add to the pool' })[0])

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 1, slot: 'dinner', assignedDate: null }),
    )
    // The card it was tapped on now reads as in the pool; its sibling does not.
    expect(await screen.findByRole('button', { name: 'In the pool' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add to the pool' })).toHaveLength(1)
  })

  it('counts what has been added in the footer action', async () => {
    await renderBoard([cardA, cardB])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    expect(screen.getByRole('button', { name: /Done — 0 added to the pool/ })).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'Add to the pool' })[0])

    expect(await screen.findByRole('button', { name: /Done — 1 added to the pool/ })).toBeInTheDocument()
  })

  it('leaves the card alone when the write fails, rather than lying about it', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)

    fireEvent.click(screen.getByRole('button', { name: 'Add to the pool' }))

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Add to the pool' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'In the pool' })).not.toBeInTheDocument()
  })
})

describe('Pick — the filter rows map to real request fields', () => {
  it('a cuisine chip goes through as `cuisines`', async () => {
    const requestPick = await renderBoard([cardA], makeOptions({ cuisines: [{ name: 'Thai', count: 12 }] }))

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Thai' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].cuisines).toEqual(['Thai'])
  })

  it('a time chip goes through as `maxCookTime`', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: '≤ 30 min' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    expect(requestPick.mock.calls[1][0].maxCookTime).toBe(30)
  })

  it('selecting one meal type asks for the whole board in that slot', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }))

    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))
    const request = requestPick.mock.calls[1][0]
    expect(request.lunches).toBe(6)
    expect(request.dinners).toBe(0)
    expect(request.batchPrep).toBe(0)
  })

  it('selecting two meal types splits the board between them', async () => {
    const requestPick = await renderBoard([cardA])

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Dinner' }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))

    requestPick.mockResolvedValueOnce(makeResult([cardC]))
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(3))

    const request = requestPick.mock.calls[2][0]
    expect(request.dinners).toBe(3)
    expect(request.lunches).toBe(3)
    expect(request.batchPrep).toBe(0)
  })

  it('clearing the filters resets every one of them in a single request', async () => {
    const requestPick = await renderBoard([cardA], makeOptions({ cuisines: [{ name: 'Thai', count: 12 }] }))

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Thai' }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(2))

    requestPick.mockResolvedValueOnce(makeResult([cardC]))
    fireEvent.click(screen.getByRole('button', { name: /Clear 1 filter/ }))
    await waitFor(() => expect(requestPick).toHaveBeenCalledTimes(3))

    const request = requestPick.mock.calls[2][0]
    expect(request.cuisines).toEqual([])
    expect(request.maxCookTime).toBeNull()
    expect(request.dinners).toBe(4)
  })
})

describe('Pick — session persistence across unmount/remount', () => {
  it('restores the board after unmount/remount without asking the server again', async () => {
    const requestPick = await renderBoard([cardA, cardB])
    const callsBeforeRemount = requestPick.mock.calls.length
    expect(sessionStorage.getItem(PICK_SESSION_KEY)).not.toBeNull()

    requestPick.unmountView()

    // Simulate the round trip through Recipe Detail and back: a fresh
    // mount, options refetched (per spec — not persisted), and no new
    // requestPick call, because the board comes back from storage.
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    render(<Pick onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card B')).toBeInTheDocument()
    expect(requestPick.mock.calls.length).toBe(callsBeforeRemount)
  })

  it('a restored session does not come back stuck busy', async () => {
    await renderBoard([cardA])

    expect(screen.getByText('1 on the board')).toBeInTheDocument()
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument()
  })

  it('finishing clears the persisted session so the board cannot be added twice', async () => {
    await renderBoard([cardA])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    fireEvent.click(screen.getByRole('button', { name: 'Add to the pool' }))
    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /Done —/ }))

    await waitFor(() => expect(sessionStorage.getItem(PICK_SESSION_KEY)).toBeNull())
  })

  it('falls back to defaults when the stored session is corrupt', async () => {
    sessionStorage.setItem(PICK_SESSION_KEY, '{not valid json')
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'requestPick').mockResolvedValue(makeResult([cardA]))

    expect(() => render(<Pick onUnauthorized={vi.fn()} />)).not.toThrow()
    expect(await screen.findByText('Card A')).toBeInTheDocument()
  })
})
