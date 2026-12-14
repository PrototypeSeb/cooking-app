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

/**
 * Session 9: the last 26 groups are ingredients that do not exist yet, or
 * one line naming two of them. Neither could be resolved before.
 */
describe('IngredientCleanup — create and split', () => {
  it('creates a new ingredient from the line, prefilled with a cleaned-up name', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(
      makeQueue([makeGroup({ normalizedText: 'thai chile flakes', sampleText: '2 tsp Thai chile flakes', suggestion: null, alternatives: [] })]),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText(/Create as a new ingredient/))

    // The quantity and unit are stripped; the name is editable.
    const nameField = screen.getByLabelText(/Ingredient name/) as HTMLInputElement
    expect(nameField.value).toBe('Thai Chile Flakes')

    fireEvent.change(screen.getByLabelText(/Where we buy it/), { target: { value: 'GMart' } })
    fireEvent.change(screen.getByLabelText(/^Aisle/), { target: { value: 'Spices' } })
    fireEvent.click(screen.getByLabelText(/^Create Thai Chile Flakes/))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.create_from_text', {
        normalizedText: 'thai chile flakes',
        sampleText: '2 tsp Thai chile flakes',
        name: 'Thai Chile Flakes',
        defaultStore: 'GMart',
        groceryLocation: ['Spices'],
        ingredientType: null,
      }),
    )
    expect(await screen.findByText(/Created Thai Chile Flakes/)).toBeInTheDocument()
  })

  it("splits the user's own example into two editable parts and sends both", async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(
      makeQueue([
        makeGroup({
          normalizedText: 'white vinegar and thai chile flakes',
          sampleText: 'White vinegar and Thai chile flakes',
          suggestion: null,
          alternatives: [],
        }),
      ]),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText(/This is two ingredients/))

    const fields = screen.getAllByLabelText(/Ingredient name — part/) as HTMLInputElement[]
    expect(fields.map((f) => f.value)).toEqual(['White Vinegar', 'Thai Chile Flakes'])

    fireEvent.click(screen.getByLabelText(/^Split —/))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.split_text', {
        normalizedText: 'white vinegar and thai chile flakes',
        sampleText: 'White vinegar and Thai chile flakes',
        targets: [
          { name: 'White Vinegar', defaultStore: null, groceryLocation: [], ingredientType: null },
          { name: 'Thai Chile Flakes', defaultStore: null, groceryLocation: [], ingredientType: null },
        ],
      }),
    )
    expect(await screen.findByText(/Split into White Vinegar \+ Thai Chile Flakes/)).toBeInTheDocument()
  })

  it('supports three or more parts', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(
      makeQueue([makeGroup({ normalizedText: 'x', sampleText: 'Carrots, celery and onion', suggestion: null, alternatives: [] })]),
    )
    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText(/This is two ingredients/))

    expect(screen.getAllByLabelText(/Ingredient name — part/)).toHaveLength(3)
    fireEvent.click(screen.getByLabelText(/Add another part/))
    expect(screen.getAllByLabelText(/Ingredient name — part/)).toHaveLength(4)
  })

  it('refuses to split into fewer than two named parts', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(
      makeQueue([makeGroup({ normalizedText: 'y', sampleText: 'Green onion', suggestion: null, alternatives: [] })]),
    )
    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText(/This is two ingredients/))

    // One guessed name plus an empty prompt row — "Split it" stays disabled
    // until the second is filled in.
    expect(screen.getByLabelText(/^Split —/)).toBeDisabled()
  })

  it('undoes a created ingredient through the same unlink op a plain link uses', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(
      makeQueue([makeGroup({ normalizedText: 'z', sampleText: 'Gochujang', suggestion: null, alternatives: [] })]),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByLabelText(/Create as a new ingredient/))
    fireEvent.click(screen.getByLabelText(/^Create Gochujang/))

    fireEvent.click(await screen.findByLabelText(/^Undo/))
    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.unlink_text', { normalizedText: 'z' }))
  })
})

/**
 * Session 11: near-duplicate ingredient MASTER rows. Different question
 * from the unmatched-text queue above — records against each other, not
 * text against a record — and the only place in the app that shows two
 * similar records side by side.
 */
function makeDup(over: Partial<api.DuplicatePair> = {}): api.DuplicatePair {
  return {
    kind: 'identical',
    a: { ingredientId: 1, name: 'Scallions', ingredientType: 'Vegetable', defaultStore: null, neverPurchase: false, usageCount: 12 },
    b: { ingredientId: 2, name: 'Scallion', ingredientType: null, defaultStore: null, neverPurchase: false, usageCount: 1 },
    ...over,
  }
}

describe('IngredientCleanup — possible duplicates', () => {
  it('lists a pair with how many recipes each side is used by', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup()]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 1, identical: 1 },
      truncated: false,
      pairs: [makeDup()],
    })

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Possible duplicates · 1')).toBeInTheDocument()
    expect(screen.getByText('12 recipes · Vegetable')).toBeInTheDocument()
    expect(screen.getByText('1 recipe')).toBeInTheDocument()
  })

  it('needs two taps to merge, and says what will be destroyed', async () => {
    // ingredient.merge is a hard DELETE with no undo (D-27). A one-tap
    // merge on a list of guesses would be a data-loss machine.
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup()]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 1, identical: 1 },
      truncated: false,
      pairs: [makeDup()],
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Merge into “Scallions”' }))
    expect(submitOp).not.toHaveBeenCalled()
    expect(screen.getByText(/“Scallion” will be deleted/)).toBeInTheDocument()
    expect(screen.getByText(/cannot be undone/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Yes, merge them' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.merge', { sourceId: 2, targetId: 1 }))
  })

  it('offers the reverse direction, keeping the less-used row when asked', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup()]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 1, identical: 1 },
      truncated: false,
      pairs: [makeDup()],
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'The other way' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, merge them' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.merge', { sourceId: 1, targetId: 2 }))
  })

  it('renders no duplicates section when that request fails, leaving the main queue intact', async () => {
    // The two are separate requests on purpose: a duplicates outage must
    // not take the screen's actual job down with it.
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup({ sampleText: 'still here' })]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockRejectedValue(new Error('boom'))

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('still here')).toBeInTheDocument()
    expect(screen.queryByText(/Possible duplicates/)).not.toBeInTheDocument()
  })

  it('header refresh button triggers immediate data reload', async () => {
    const fetchQueue = vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup({ sampleText: 'Item 1' })]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({ totals: { pairs: 0, identical: 0 }, truncated: false, pairs: [] })
    vi.spyOn(api, 'fetchPantry').mockResolvedValue({ categories: [], overdue: [], components: [], settings: {} })

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)
    await screen.findByText('Item 1')
    expect(fetchQueue).toHaveBeenCalledTimes(1)

    const refreshBtn = screen.getByRole('button', { name: 'Refresh cleanup queue' })
    expect(refreshBtn).toBeInTheDocument()

    fetchQueue.mockResolvedValueOnce(makeQueue([makeGroup({ sampleText: 'Item 2' })]))
    fireEvent.click(refreshBtn)

    await waitFor(() => expect(fetchQueue).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Item 2')).toBeInTheDocument()
  })

  it('dismisses a duplicate pair with "Keep both (Not a duplicate)", collapsing the card with an undo affordance', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup()]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 1, identical: 1 },
      truncated: false,
      pairs: [makeDup()],
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    const keepBothBtn = await screen.findByRole('button', { name: 'Keep both (Not a duplicate)' })
    fireEvent.click(keepBothBtn)

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.dismiss_duplicate', {
        sourceId: 1,
        targetId: 2,
      }),
    )

    expect(await screen.findByText(/Kept both “Scallions” and “Scallion”/)).toBeInTheDocument()
    const undoBtn = screen.getByRole('button', { name: 'Undo' })
    expect(undoBtn).toBeInTheDocument()

    // Test Undo
    fireEvent.click(undoBtn)
    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.undismiss_duplicate', {
        sourceId: 1,
        targetId: 2,
      }),
    )
    expect(await screen.findByRole('button', { name: 'Merge into “Scallions”' })).toBeInTheDocument()
  })

  it('dismisses a vague group with "Keep both (Not a duplicate)", submitting dismiss ops and supporting undo', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup()]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 0, identical: 0 },
      truncated: false,
      pairs: [],
      vague: [
        {
          ingredient: { ingredientId: 10, name: 'Vinegar', usageCount: 2, defaultStore: null, neverPurchase: false, ingredientType: null },
          candidates: [
            { ingredientId: 11, name: 'White Vinegar', usageCount: 5, defaultStore: null, neverPurchase: false, ingredientType: null, adds: 'White' },
          ],
        },
      ],
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Vague ingredients · 1')).toBeInTheDocument()
    const keepBothBtn = screen.getByRole('button', { name: 'Keep both (Not a duplicate)' })
    fireEvent.click(keepBothBtn)

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.dismiss_duplicate', {
        sourceId: 10,
        targetId: 11,
      }),
    )

    expect(await screen.findByText(/Kept “Vinegar” as distinct/)).toBeInTheDocument()
    const undoBtn = screen.getByRole('button', { name: 'Undo' })
    fireEvent.click(undoBtn)

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.undismiss_duplicate', {
        sourceId: 10,
        targetId: 11,
      }),
    )
    expect(await screen.findByRole('button', { name: 'Keep both (Not a duplicate)' })).toBeInTheDocument()
  })

  it('labels synonym and typo duplicate pairs clearly and supports dismissing them', async () => {
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue(makeQueue([makeGroup({ confidence: 'synonym' })]))
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 2, identical: 0, synonym: 1, typo: 1 },
      truncated: false,
      pairs: [
        makeDup({
          kind: 'synonym',
          a: { ingredientId: 1, name: 'Green Onion', ingredientType: 'Vegetable', defaultStore: null, neverPurchase: false, usageCount: 10 },
          b: { ingredientId: 2, name: 'Scallion', ingredientType: null, defaultStore: null, neverPurchase: false, usageCount: 1 },
        }),
        makeDup({
          kind: 'typo',
          a: { ingredientId: 3, name: 'Greek Yogurt', ingredientType: 'Dairy', defaultStore: null, neverPurchase: false, usageCount: 8 },
          b: { ingredientId: 4, name: 'Greek Yoghurt', ingredientType: null, defaultStore: null, neverPurchase: false, usageCount: 1 },
        }),
      ],
    })
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientCleanup onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('CULINARY SYNONYM')).toBeInTheDocument()
    expect(screen.getByText('POSSIBLE TYPO')).toBeInTheDocument()
    expect(screen.getByText('Ready to link · 1')).toBeInTheDocument()

    const dismissButtons = screen.getAllByRole('button', { name: 'Keep both (Not a duplicate)' })
    fireEvent.click(dismissButtons[0])

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.dismiss_duplicate', {
        sourceId: 1,
        targetId: 2,
      }),
    )
  })
})
