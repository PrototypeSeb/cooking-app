import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuickAdd } from './QuickAdd'
import * as api from '../lib/api'
import type { IngredientSearchResult } from '../lib/api'

/**
 * The `out` mode is the one genuinely new capability in Blend draft 3, and
 * its whole value is that it does TWO things per tap — sets the pantry
 * status AND puts the item on the next list. A regression that quietly
 * dropped either half would look fine on screen (the sheet still closes,
 * the toast still fires) and be wrong in the data, so both ops are
 * asserted explicitly here rather than inferred from the UI.
 */

function ingredient(overrides: Partial<IngredientSearchResult> = {}): IngredientSearchResult {
  return {
    id: 42,
    name: 'Toasted Sesame Oil',
    defaultStore: 'GMart',
    groceryLocation: ['Middle Aisles'],
    neverPurchase: false,
    ...overrides,
  } as IngredientSearchResult
}

afterEach(() => {
  vi.restoreAllMocks()
})

async function typeAndWait(text = 'ses') {
  fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: text } })
  return screen.findByText('Toasted Sesame Oil')
}

describe('QuickAdd — add mode', () => {
  it('adds to the grocery list and does NOT touch the pantry', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onAdded = vi.fn()

    render(<QuickAdd mode="add" onClose={vi.fn()} onAdded={onAdded} />)
    await typeAndWait()
    fireEvent.click(screen.getByText('Toasted Sesame Oil'))

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('Popped Toasted Sesame Oil on the list'))
    expect(submitOp).toHaveBeenCalledWith('grocery.add_manual', { listId: null, ingredientId: 42 })
    expect(submitOp).toHaveBeenCalledTimes(1)
    expect(submitOp).not.toHaveBeenCalledWith('pantry.set_status', expect.anything())
  })

  it('titles itself "Quick add" and shows the ingredient\'s usual store', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])

    render(<QuickAdd mode="add" onClose={vi.fn()} onAdded={vi.fn()} />)

    expect(screen.getByRole('heading', { name: 'Quick add' })).toBeInTheDocument()
    await typeAndWait()
    expect(screen.getByText('GMART · MIDDLE AISLES')).toBeInTheDocument()
  })

  it('lets an unmatched name be added as a new free-text item', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onAdded = vi.fn()

    render(<QuickAdd mode="add" onClose={vi.fn()} onAdded={onAdded} />)
    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 'nori sheets' } })

    const button = await screen.findByText('Add "nori sheets" to the list')
    fireEvent.click(button)

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('Popped nori sheets on the list'))
    expect(submitOp).toHaveBeenCalledWith('grocery.add_manual', { listId: null, ingredientId: null, displayName: 'nori sheets' })
    expect(submitOp).not.toHaveBeenCalledWith('pantry.set_status', expect.anything())
  })

  it('does not report success when the free-text add fails', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([])
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)
    const onAdded = vi.fn()

    render(<QuickAdd mode="add" onClose={vi.fn()} onAdded={onAdded} />)
    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 'nori sheets' } })

    const button = await screen.findByText('Add "nori sheets" to the list')
    fireEvent.click(button)

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(onAdded).not.toHaveBeenCalled()
  })
})

describe('QuickAdd — out mode', () => {
  it('marks the ingredient out of stock AND puts it on the list', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onAdded = vi.fn()

    render(<QuickAdd mode="out" onClose={vi.fn()} onAdded={onAdded} />)
    await typeAndWait()
    fireEvent.click(screen.getByText('Toasted Sesame Oil'))

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('Toasted Sesame Oil marked out — on the next list'))
    expect(submitOp).toHaveBeenCalledWith('pantry.set_status', { ingredientId: 42, status: 'out_of_stock' })
    expect(submitOp).toHaveBeenCalledWith('grocery.add_manual', { listId: null, ingredientId: 42 })
  })

  it('says up front that it does both things, rather than surprising you', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])

    render(<QuickAdd mode="out" onClose={vi.fn()} onAdded={vi.fn()} />)

    expect(screen.getByRole('heading', { name: 'Mark out of stock' })).toBeInTheDocument()
    await typeAndWait()
    expect(screen.getByText('MARK OUT · ADD TO NEXT LIST')).toBeInTheDocument()
  })

  it('does not report success when the list write fails', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)
    const onAdded = vi.fn()

    render(<QuickAdd mode="out" onClose={vi.fn()} onAdded={onAdded} />)
    await typeAndWait()
    fireEvent.click(screen.getByText('Toasted Sesame Oil'))

    await waitFor(() => expect(api.submitOp).toHaveBeenCalled())
    expect(onAdded).not.toHaveBeenCalled()
  })

  it('does NOT offer free-text creation — there is no ingredient id to mark out', async () => {
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([])

    render(<QuickAdd mode="out" onClose={vi.fn()} onAdded={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 'nori sheets' } })

    expect(await screen.findByText('Nothing by that name yet — no bother, add it from the list screen.')).toBeInTheDocument()
    expect(screen.queryByText('Add "nori sheets" to the list')).not.toBeInTheDocument()
  })
})

describe('QuickAdd — search threshold', () => {
  it('waits for two characters before searching, and searches at 2 characters', async () => {
    const searchIngredients = vi.spyOn(api, 'searchIngredients').mockResolvedValue([ingredient()])

    render(<QuickAdd onClose={vi.fn()} onAdded={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 's' } })

    expect(await screen.findByText('Keep typing…')).toBeInTheDocument()
    expect(searchIngredients).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText('Two letters is plenty…'), { target: { value: 'se' } })
    expect(await screen.findByText('Toasted Sesame Oil')).toBeInTheDocument()
    expect(searchIngredients).toHaveBeenCalledWith('se')
  })
})
