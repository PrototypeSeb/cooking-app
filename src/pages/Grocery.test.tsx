import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Grocery } from './Grocery'
import * as api from '../lib/api'
import { UnauthorizedError, type GroceryList } from '../lib/api'

function makeList(overrides: Partial<GroceryList> = {}): GroceryList {
  return {
    listId: 1,
    planId: 1,
    completedAt: null,
    items: [
      {
        id: 1,
        ingredientId: 10,
        name: 'Bacon',
        amountTotal: 1,
        unit: 'lb',
        source: 'from_meal',
        store: 'Food Lion',
        aisle: 'Meat',
        isSpecialtyStore: false,
        status: 'needed',
        skipReason: null,
        substitutedIngredientName: null,
        pantryStatus: null,
        sources: [],
      },
    ],
    staples: [],
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Grocery rebuild failure handling', () => {
  it('keeps the list on screen and shows a dismissible timeout banner on an aborted rebuild', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    vi.spyOn(api, 'rebuildGroceryList').mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    const onUnauthorized = vi.fn()

    render(<Grocery onUnauthorized={onUnauthorized} />)
    expect(await screen.findByText('Bacon')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from plan' }))

    expect(await screen.findByText(/ran out of time/)).toBeInTheDocument()
    // The list itself is still there — a failed rebuild must not blank the screen.
    expect(screen.getByText('Bacon')).toBeInTheDocument()
    expect(onUnauthorized).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/ran out of time/)).not.toBeInTheDocument()
  })

  it('shows generic failure copy for a non-abort error', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    vi.spyOn(api, 'rebuildGroceryList').mockRejectedValue(new Error('Failed to rebuild grocery list: 500'))

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from plan' }))

    expect(await screen.findByText(/didn't go through/)).toBeInTheDocument()
    expect(screen.getByText('Bacon')).toBeInTheDocument()
  })

  it('calls onUnauthorized instead of showing a banner when the session is gone', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    vi.spyOn(api, 'rebuildGroceryList').mockRejectedValue(new UnauthorizedError())
    const onUnauthorized = vi.fn()

    render(<Grocery onUnauthorized={onUnauthorized} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from plan' }))

    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled())
    expect(screen.queryByText(/ran out of time/)).not.toBeInTheDocument()
    expect(screen.queryByText(/didn't go through/)).not.toBeInTheDocument()
  })

  it('clears the banner and updates the list on a successful retry', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    const rebuilt = makeList({ items: [] })
    vi.spyOn(api, 'rebuildGroceryList').mockRejectedValueOnce(new DOMException('Aborted', 'AbortError')).mockResolvedValueOnce(rebuilt)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from plan' }))
    await screen.findByText(/ran out of time/)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(screen.queryByText(/ran out of time/)).not.toBeInTheDocument())
    expect(screen.getByText(/Nothing on the list yet/)).toBeInTheDocument()
    // The empty state links straight to Plan — rebuilding an empty list does
    // nothing useful until something's actually planned.
    expect(screen.getByRole('link', { name: 'plan some meals' })).toHaveAttribute('href', '/plan')
  })
})

describe('Grocery load failure handling', () => {
  it('shows a load error with no list data, and Reload recovers once the fetch succeeds', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(makeList())

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText("Couldn't load the grocery list.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    expect(await screen.findByText('Bacon')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load the grocery list.")).not.toBeInTheDocument()
  })
})
