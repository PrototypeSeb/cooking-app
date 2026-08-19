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

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from pool' }))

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

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from pool' }))

    expect(await screen.findByText(/didn't go through/)).toBeInTheDocument()
    expect(screen.getByText('Bacon')).toBeInTheDocument()
  })

  it('calls onUnauthorized instead of showing a banner when the session is gone', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    vi.spyOn(api, 'rebuildGroceryList').mockRejectedValue(new UnauthorizedError())
    const onUnauthorized = vi.fn()

    render(<Grocery onUnauthorized={onUnauthorized} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from pool' }))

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

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild from pool' }))
    await screen.findByText(/ran out of time/)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(screen.queryByText(/ran out of time/)).not.toBeInTheDocument())
    expect(screen.getByText(/Nothing on the list yet/)).toBeInTheDocument()
    // The empty state links straight to Plan — rebuilding an empty list does
    // nothing useful until something's actually planned.
    expect(screen.getByRole('link', { name: 'fill the pool' })).toHaveAttribute('href', '/plan')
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

describe('Grocery — "In the cart" drawer', () => {
  it('renders a needed item in its aisle, and a bought item in the collapsed In the cart drawer instead', async () => {
    const list = makeList({
      items: [
        { ...makeList().items[0], id: 1, name: 'Bacon', status: 'needed' },
        { ...makeList().items[0], id: 2, name: 'Eggs', status: 'bought' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Bacon')).toBeInTheDocument()
    // "Eggs" is not visible up front — it's inside the collapsed drawer.
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()
  })

  it('is collapsed by default, and expanding it reveals the bought item and its Undo control', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 2, name: 'Eggs', status: 'bought' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    const drawerToggle = await screen.findByRole('button', { name: /In the cart \(1\)/ })
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()

    fireEvent.click(drawerToggle)

    expect(await screen.findByText('Eggs')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('shows a skipped item\'s reason inside the drawer', async () => {
    const list = makeList({
      items: [
        {
          ...makeList().items[0],
          id: 2,
          name: 'Peanut Oil',
          status: 'skipped',
          skipReason: 'substituting',
          substitutedIngredientName: 'Sunflower Oil',
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /In the cart \(1\)/ }))

    expect(await screen.findByText('Peanut Oil')).toBeInTheDocument()
    expect(screen.getByText((_, element) => element?.tagName === 'SPAN' && !!element.textContent?.includes('using Sunflower Oil instead'))).toBeInTheDocument()
  })

  it('Undo from inside the drawer submits grocery.set_status with status "needed" and the item returns to its aisle', async () => {
    const boughtList = makeList({
      items: [{ ...makeList().items[0], id: 2, name: 'Eggs', status: 'bought', aisle: 'Dairy' }],
    })
    const undoneList = makeList({
      items: [{ ...makeList().items[0], id: 2, name: 'Eggs', status: 'needed', aisle: 'Dairy' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValueOnce(boughtList).mockResolvedValueOnce(undoneList)
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Grocery onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /In the cart \(1\)/ }))
    expect(await screen.findByText('Eggs')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(submitOp).toHaveBeenCalledWith('grocery.set_status', {
      itemId: 2,
      status: 'needed',
      resolvedBy: null,
    })

    // The refetch reports it needed again — it should now render in its
    // aisle, and the drawer (empty again) should be gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: /In the cart/ })).not.toBeInTheDocument())
    expect(screen.getByText('Eggs')).toBeInTheDocument()
  })

  it('does not render an aisle whose items are all resolved', async () => {
    const list = makeList({
      items: [
        { ...makeList().items[0], id: 1, name: 'Bacon', status: 'bought', aisle: 'Meat', store: 'Food Lion' },
        { ...makeList().items[0], id: 2, name: 'Milk', status: 'needed', aisle: 'Dairy', store: 'Food Lion' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Milk')).toBeInTheDocument()
    // "Meat" aisle has nothing needed left in it — it shouldn't render at all.
    expect(screen.queryByText('Meat')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()
  })

  it('clusters a same-name ingredient correctly on both sides of the split: two lines still needed in the aisle, one resolved line in the cart', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Ginger', amountTotal: 1, unit: 'tsp', status: 'needed' },
        { ...base, id: 2, name: 'Ginger', amountTotal: null, unit: null, status: 'needed' },
        { ...base, id: 3, name: 'Ginger', amountTotal: 2, unit: 'tbsp', status: 'bought' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    // In the aisle: one clustered "Ginger" heading over its two needed lines.
    expect(await screen.findAllByText('Ginger')).toHaveLength(1)
    expect(screen.getByText('amount not specified')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /In the cart \(1\)/ }))

    // In the cart: the third (bought) line renders as its own single row —
    // clusterByName only groups when more than one item shares the name
    // within that list, so the aisle's two-line cluster and the cart's
    // one-line entry don't collide or duplicate each other.
    await waitFor(() => expect(screen.getAllByText('Ginger').length).toBeGreaterThanOrEqual(2))
  })
})

describe('Grocery — collapsible store sections (By Store view)', () => {
  afterEach(() => {
    sessionStorage.clear()
  })

  it('collapsing a store hides its items but keeps the header, now showing the still-needed count', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', store: 'Food Lion', aisle: 'Meat', status: 'needed' },
        { ...base, id: 2, name: 'Chips', store: 'Aldi', aisle: 'Middle Aisles', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Bacon')).toBeInTheDocument()
    expect(screen.getByText('Chips')).toBeInTheDocument()

    const foodLionHeader = screen.getByRole('button', { name: 'Collapse Food Lion' })
    fireEvent.click(foodLionHeader)

    // Its item is gone, but the header itself — and the other store's
    // section — are still on screen.
    expect(screen.queryByText('Bacon')).not.toBeInTheDocument()
    expect(screen.getByText('Chips')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Food Lion, 1 needed' })).toBeInTheDocument()
  })

  it('persists the collapsed set across a remount via sessionStorage', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [{ ...base, id: 1, name: 'Bacon', store: 'Food Lion', aisle: 'Meat', status: 'needed' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    const { unmount } = render(<Grocery onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Bacon')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Food Lion' }))
    expect(screen.queryByText('Bacon')).not.toBeInTheDocument()
    unmount()

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByRole('button', { name: 'Expand Food Lion, 1 needed' })
    // Still collapsed after remount — Bacon never reappears.
    expect(screen.queryByText('Bacon')).not.toBeInTheDocument()
  })
})

describe('Grocery — By Section view', () => {
  afterEach(() => {
    sessionStorage.clear()
  })

  it('switching to By Section groups by aisle across stores, with no store headers, and shows each item\'s usual store', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', store: 'Food Lion', aisle: 'Meat', status: 'needed' },
        { ...base, id: 2, name: 'Chorizo', store: 'Aldi', aisle: 'Meat', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByRole('button', { name: 'By section' }))

    // One "Meat" aisle heading covering both stores' items — no separate
    // "Food Lion" / "Aldi" store headers anywhere on screen.
    expect(await screen.findByRole('heading', { name: 'Meat' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Food Lion' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Aldi' })).not.toBeInTheDocument()
    expect(screen.getByText('Bacon')).toBeInTheDocument()
    expect(screen.getByText('Chorizo')).toBeInTheDocument()
    // Each item still shows which store it's normally from, as a quiet
    // secondary label, even though the aisle group ignores store.
    expect(screen.getByText(/usually Food Lion/)).toBeInTheDocument()
    expect(screen.getByText(/usually Aldi/)).toBeInTheDocument()
  })

  it('collapsing an aisle in By Section mode hides its items and shows the needed count', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [{ ...base, id: 1, name: 'Bacon', store: 'Food Lion', aisle: 'Meat', status: 'needed' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')
    fireEvent.click(screen.getByRole('button', { name: 'By section' }))
    await screen.findByRole('heading', { name: 'Meat' })

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Meat' }))

    expect(screen.queryByText('Bacon')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Meat, 1 needed' })).toBeInTheDocument()
  })

  it('the In the cart drawer still partitions resolved items correctly in By Section mode', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', store: 'Food Lion', aisle: 'Meat', status: 'needed' },
        { ...base, id: 2, name: 'Eggs', store: 'Aldi', aisle: 'Dairy', status: 'bought' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')
    fireEvent.click(screen.getByRole('button', { name: 'By section' }))
    await screen.findByRole('heading', { name: 'Meat' })

    // Resolved item is in the drawer, not in an aisle group.
    expect(screen.queryByText('Eggs')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /In the cart \(1\)/ }))
    expect(await screen.findByText('Eggs')).toBeInTheDocument()
    // Still-needed Bacon stays in its aisle group, unaffected.
    expect(screen.getByText('Bacon')).toBeInTheDocument()
  })

  it('clusters a same-name item across two different stores into one heading in By Section mode', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Butter', store: 'Food Lion', aisle: 'Dairy', amountTotal: 1, unit: 'cup', status: 'needed' },
        { ...base, id: 2, name: 'Butter', store: 'Aldi', aisle: 'Dairy', amountTotal: 2, unit: 'tbsp', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    // In By Store (default) view, Food Lion's and Aldi's Butter render as
    // two separate, unclustered rows — wait for both before switching.
    await waitFor(() => expect(screen.getAllByText('Butter')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'By section' }))

    // One clustered "Butter" heading, not two disconnected rows — same
    // clustering guarantee as the By Store view, now spanning stores.
    await waitFor(() => expect(screen.getAllByText('Butter')).toHaveLength(1))
    expect(screen.getByText(/usually Food Lion/)).toBeInTheDocument()
    expect(screen.getByText(/usually Aldi/)).toBeInTheDocument()
  })
})
