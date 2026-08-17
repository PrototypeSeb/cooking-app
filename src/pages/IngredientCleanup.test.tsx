import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IngredientCleanup } from './IngredientCleanup'
import * as api from '../lib/api'
import { OfflineError, type CleanupGroup, type CleanupQueue } from '../lib/api'

function makeGroup(overrides: Partial<CleanupGroup> = {}): CleanupGroup {
  return {
    normalizedText: 'thinly sliced scallions',
    sampleText: 'Thinly sliced scallions',
    lineCount: 4,
    recipes: [{ slug: 'chicken-congee', title: 'Chicken Congee' }],
    confidence: 'exact',
    suggestion: { id: 343, name: 'Green Onion' },
    alternatives: [{ id: 21, name: 'Chives' }],
    ...overrides,
  }
}

function makeQueue(groups: CleanupGroup[]): CleanupQueue {
  return {
    totals: {
      groups: groups.length,
      lines: groups.reduce((sum, g) => sum + g.lineCount, 0),
      suggested: groups.filter((g) => g.suggestion !== null).length,
      undecided: groups.filter((g) => g.suggestion === null).length,
    },
    groups,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IngredientCleanup', () => {
  it('shows 20 groups at a time, revealing the rest with "Show 20 more"', async () => {
    const groups = Array.from({ length: 25 }, (_, i) =>
      makeGroup({ normalizedText: `text-${i}`, sampleText: `Text ${i}` }),
    )
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    await screen.findByText('Text 0')
    expect(screen.getAllByRole('listitem')).toHaveLength(20)
    expect(screen.queryByText('Text 20')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Show 20 more'))

    expect(screen.getAllByRole('listitem')).toHaveLength(25)
    expect(screen.getByText('Text 20')).toBeInTheDocument()
  })

  it('splits groups into "Ready to link" (exact/alias/contained) and "Needs a decision" (ambiguous/none), each with its own count', async () => {
    const groups = [
      makeGroup({ normalizedText: 'a', sampleText: 'A', confidence: 'exact' }),
      makeGroup({ normalizedText: 'b', sampleText: 'B', confidence: 'alias' }),
      makeGroup({ normalizedText: 'c', sampleText: 'C', confidence: 'ambiguous', suggestion: null }),
    ]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Ready to link · 2')).toBeInTheDocument()
    expect(screen.getByText('Needs a decision · 1')).toBeInTheDocument()
  })

  it('tapping "Link to X" submits ingredient.link_text and collapses the card in place, without reordering its siblings', async () => {
    const groups = [
      makeGroup({ normalizedText: 'a', sampleText: 'A', suggestion: { id: 1, name: 'Ing A' } }),
      makeGroup({ normalizedText: 'b', sampleText: 'B', suggestion: { id: 343, name: 'Green Onion' } }),
      makeGroup({ normalizedText: 'c', sampleText: 'C', suggestion: { id: 3, name: 'Ing C' } }),
    ]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    await screen.findByText('A')

    fireEvent.click(screen.getByRole('button', { name: 'Link to Green Onion — B' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.link_text', {
        normalizedText: 'b',
        sampleText: 'B',
        ingredientId: 343,
      }),
    )

    await screen.findByText(/Linked to Green Onion/)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('A')).toBeInTheDocument()
    expect(within(items[1]).getByText(/Linked to Green Onion/)).toBeInTheDocument()
    expect(within(items[2]).getByText('C')).toBeInTheDocument()
  })

  it('Undo on a linked row submits ingredient.unlink_text', async () => {
    const groups = [makeGroup({ normalizedText: 'b', sampleText: 'B', suggestion: { id: 343, name: 'Green Onion' } })]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    await screen.findByText('B')

    fireEvent.click(screen.getByRole('button', { name: 'Link to Green Onion — B' }))
    await screen.findByText(/Linked to Green Onion/)

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.unlink_text', { normalizedText: 'b' }))
  })

  it('"Never buy" submits text.set_never_purchase with neverPurchase true, and its Undo sends false', async () => {
    const groups = [makeGroup({ normalizedText: 'b', sampleText: 'B' })]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    await screen.findByText('B')

    fireEvent.click(screen.getByRole('button', { name: 'Never buy — B' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('text.set_never_purchase', {
        normalizedText: 'b',
        sampleText: 'B',
        neverPurchase: true,
      }),
    )
    await screen.findByText(/Won't buy/)

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('text.set_never_purchase', {
        normalizedText: 'b',
        sampleText: 'B',
        neverPurchase: false,
      }),
    )
  })

  it('"Skip" sends no op and only hides the card for this session', async () => {
    const groups = [
      makeGroup({ normalizedText: 'a', sampleText: 'A' }),
      makeGroup({ normalizedText: 'b', sampleText: 'B' }),
    ]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    await screen.findByText('A')

    fireEvent.click(screen.getByRole('button', { name: 'Skip for now — A' }))

    await waitFor(() => expect(screen.queryByText('A')).not.toBeInTheDocument())
    expect(screen.getByText('B')).toBeInTheDocument()
    expect(submitOp).not.toHaveBeenCalled()
  })

  it('the progress header count updates as items resolve', async () => {
    const groups = [
      makeGroup({ normalizedText: 'a', sampleText: 'A' }),
      makeGroup({ normalizedText: 'b', sampleText: 'B' }),
    ]
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue(groups))
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('0 of 2 sorted out')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Link to Green Onion — A' }))

    await waitFor(() => expect(screen.getByText('1 of 2 sorted out')).toBeInTheDocument())
  })

  it('renders an honest "needs a connection" state when offline, not an error', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockRejectedValue(new OfflineError())

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Ingredient cleanup needs a connection.')).toBeInTheDocument()
    expect(screen.getByText('Your grocery list still works offline.')).toBeInTheDocument()
  })

  it('shows a genuinely finished empty state when totals.groups is 0', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([]))

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('All caught up')).toBeInTheDocument()
  })
})
