import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Pick } from './Pick'
import * as api from '../lib/api'
import type { PickCard, PickOptions, PickResult } from '../lib/api'

// Must match PICK_SESSION_STORAGE_KEY in Pick.tsx.
const PICK_SESSION_KEY = 'cooking-app:pick-session:v1'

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

function makeOptions(): PickOptions {
  return { cuisines: [], equipment: [], effortCounts: { low: 0, medium: 0, project: 0 } }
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

describe('Pick — Keep vs. reroll pin are separate concerns', () => {
  async function renderWithInitialShortlist() {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    const requestPick = vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult([cardA, cardB, cardC, cardD]))

    render(<Pick onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Show me options' }))

    expect(await screen.findByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card B')).toBeInTheDocument()
    expect(screen.getByText('Card C')).toBeInTheDocument()
    expect(screen.getByText('Card D')).toBeInTheDocument()

    return requestPick
  }

  it('tapping Keep on one card marks only that card as Kept', async () => {
    await renderWithInitialShortlist()

    const keepButtons = screen.getAllByRole('button', { name: 'Keep' })
    expect(keepButtons).toHaveLength(4)
    fireEvent.click(keepButtons[0]) // Card A

    expect(screen.getByRole('button', { name: 'Kept' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Keep' })).toHaveLength(3)
  })

  it('reroll (Swap) on an unkept card does not auto-keep the rest — the reported bug', async () => {
    const requestPick = await renderWithInitialShortlist()

    // Keep card A.
    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' })[0])
    expect(screen.getByRole('button', { name: 'Kept' })).toBeInTheDocument()

    // The server echoes `locked: true` on every pinned card (A, C, D) —
    // this is exactly the response shape that produced the original bug.
    requestPick.mockResolvedValueOnce(
      makeResult([
        { ...cardA, locked: true },
        { ...cardC, locked: true },
        { ...cardD, locked: true },
        { ...cardE, locked: false },
      ]),
    )

    // Swap card B (the first visible Swap button, since A has no Swap button).
    fireEvent.click(screen.getAllByRole('button', { name: 'Swap' })[0])

    await screen.findByText('Card E')
    expect(screen.queryByText('Card B')).not.toBeInTheDocument()

    // C and D must still read "Keep", not "Kept" — the reported bug.
    expect(screen.getAllByRole('button', { name: 'Keep' }).length).toBeGreaterThanOrEqual(2)

    // Card A is still the only one showing "Kept".
    expect(screen.getAllByRole('button', { name: 'Kept' })).toHaveLength(1)
  })

  it('card A is still Kept after swapping card B', async () => {
    const requestPick = await renderWithInitialShortlist()

    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' })[0]) // Card A

    requestPick.mockResolvedValueOnce(
      makeResult([
        { ...cardA, locked: true },
        { ...cardC, locked: true },
        { ...cardD, locked: true },
        { ...cardE, locked: false },
      ]),
    )
    fireEvent.click(screen.getAllByRole('button', { name: 'Swap' })[0]) // Card B

    await screen.findByText('Card E')

    const cardARow = screen.getByText('Card A').closest('div.flex.gap-3')
    expect(cardARow).not.toBeNull()
    expect(cardARow!.querySelector('button[aria-pressed="true"]')?.textContent).toBe('Kept')
  })

  it('the reroll request still pins the other cards and excludes the rerolled one', async () => {
    const requestPick = await renderWithInitialShortlist()

    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' })[0]) // Card A

    requestPick.mockResolvedValueOnce(
      makeResult([
        { ...cardA, locked: true },
        { ...cardC, locked: true },
        { ...cardD, locked: true },
        { ...cardE, locked: false },
      ]),
    )
    fireEvent.click(screen.getAllByRole('button', { name: 'Swap' })[0]) // Card B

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

  it('Swap does not render on a card the user has Kept', async () => {
    await renderWithInitialShortlist()

    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' })[0]) // Card A

    const cardARow = screen.getByText('Card A').closest('div.flex.gap-3')
    expect(cardARow).not.toBeNull()
    expect(cardARow!.querySelector('button')?.textContent).not.toBe('Swap')
    expect(
      Array.from(cardARow!.querySelectorAll('button')).some((b) => b.textContent === 'Swap'),
    ).toBe(false)
  })
})

describe('Pick — session persistence across unmount/remount', () => {
  it('restores the shortlist and a Kept card after unmount/remount', async () => {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    const requestPick = vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult([cardA, cardB]))

    const { unmount } = render(<Pick onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show me options' }))
    expect(await screen.findByText('Card A')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' })[0]) // Card A
    expect(screen.getByRole('button', { name: 'Kept' })).toBeInTheDocument()

    const callsBeforeRemount = requestPick.mock.calls.length

    unmount()

    // Simulate the round trip through Recipe Detail and back: a fresh
    // mount, options refetched (per spec — not persisted), no new
    // requestPick call expected — the shortlist comes back from storage.
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    render(<Pick onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Card A')).toBeInTheDocument()
    expect(screen.getByText('Card B')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kept' })).toBeInTheDocument()
    expect(requestPick.mock.calls.length).toBe(callsBeforeRemount)
  })

  it('a restored session does not come back stuck busy', async () => {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult([cardA]))

    const { unmount } = render(<Pick onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show me options' }))
    await screen.findByText('Card A')
    unmount()

    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    render(<Pick onUnauthorized={vi.fn()} />)

    await screen.findByText('Card A')
    expect(screen.getByRole('button', { name: 'Start over' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Thinking…' })).not.toBeInTheDocument()
  })

  it('accept() clears the persisted session', async () => {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult([cardA]))
    vi.spyOn(api, 'submitOp').mockResolvedValue({} as never)

    const { unmount } = render(<Pick onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show me options' }))
    await screen.findByText('Card A')

    fireEvent.click(screen.getByRole('button', { name: /Add \d+ to this week/ }))
    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(sessionStorage.getItem(PICK_SESSION_KEY)).toBeNull()

    unmount()

    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    render(<Pick onUnauthorized={vi.fn()} />)

    await screen.findByRole('button', { name: 'Show me options' })
    expect(screen.queryByText('Card A')).not.toBeInTheDocument()
  })

  it('"Start over" clears the persisted session before the new request lands', async () => {
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())
    const requestPick = vi.spyOn(api, 'requestPick').mockResolvedValueOnce(makeResult([cardA]))

    render(<Pick onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show me options' }))
    await screen.findByText('Card A')
    expect(sessionStorage.getItem(PICK_SESSION_KEY)).not.toBeNull()

    requestPick.mockResolvedValueOnce(makeResult([cardB]))
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))

    // Cleared synchronously in the click handler, before the new
    // requestPick call resolves and re-persists the fresh session.
    expect(sessionStorage.getItem(PICK_SESSION_KEY)).toBeNull()

    await screen.findByText('Card B')
  })

  it('falls back to defaults when the stored session is corrupt', async () => {
    sessionStorage.setItem(PICK_SESSION_KEY, '{not valid json')
    vi.spyOn(api, 'fetchPickOptions').mockResolvedValue(makeOptions())

    expect(() => render(<Pick onUnauthorized={vi.fn()} />)).not.toThrow()
    expect(await screen.findByRole('button', { name: 'Show me options' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kept' })).not.toBeInTheDocument()
  })
})
