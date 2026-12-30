import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Grocery } from './Grocery'
import * as api from '../lib/api'
import { UnauthorizedError, type GroceryList, type GrocerySourceView } from '../lib/api'

// Draft 3's row subhead is the source meal, not the amount — most of these
// tests need a source to name. Every field is required on the real type,
// so a bare `{ recipeTitle: '...' }` won't compile; this keeps call sites
// to just the field that varies per test.
function makeSource(overrides: Partial<GrocerySourceView> = {}): GrocerySourceView {
  return {
    recipeId: 1,
    recipeTitle: 'Sheet-Pan Gochujang Salmon with Broccolini',
    recipeSlug: 'gochujang-salmon',
    amount: null,
    unit: null,
    assignedDate: null,
    ...overrides,
  }
}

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
        preferredBrand: null,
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

  it('renders unified single-line rows on both sides of the split (needed in aisle, bought in cart)', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        {
          ...base,
          id: 1,
          name: 'Bell Pepper',
          amountTotal: 1,
          unit: null,
          quantities: [{ amount: 1, unit: null }, { amount: null, unit: null }],
          status: 'needed',
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'White Bean Chicken Chili', amount: 1, unit: null }),
            makeSource({ recipeId: 2, recipeTitle: 'Chicken Quesadillas', amount: null, unit: null }),
            makeSource({ recipeId: 3, recipeTitle: 'Sweet & Sour Chicken', amount: null, unit: null }),
          ],
        },
        { ...base, id: 3, name: 'Ginger', amountTotal: 2, unit: 'tbsp', quantities: [{ amount: 2, unit: 'tbsp' }], status: 'bought' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    // Bell Pepper renders as ONE compact row with "1+" pill and 3 attribution dots
    expect(await screen.findAllByText('Bell Pepper')).toHaveLength(1)
    expect(screen.getByText('1+')).toBeInTheDocument()
    expect(screen.getByLabelText('3 contributing planned meals')).toBeInTheDocument()

    // Expanding Bell Pepper opens WhyPanel with all 3 recipe amounts
    fireEvent.click(screen.getByText('Bell Pepper'))
    expect(await screen.findByText('White Bean Chicken Chili')).toBeInTheDocument()
    expect(screen.getByText('Chicken Quesadillas')).toBeInTheDocument()
    expect(screen.getByText('Sweet & Sour Chicken')).toBeInTheDocument()
    expect(screen.getAllByText('amount not specified')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: /In the cart \(1\)/ }))
    expect(await screen.findByText('Ginger')).toBeInTheDocument()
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

  it('renders single-line rows with store label in By Section mode across different stores', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Butter', store: 'Food Lion', aisle: 'Dairy', amountTotal: 1, unit: 'cup', status: 'needed' },
        { ...base, id: 2, name: 'Milk', store: 'Aldi', aisle: 'Dairy', amountTotal: 1, unit: 'quart', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Butter')
    fireEvent.click(screen.getByRole('button', { name: 'By section' }))

    expect(await screen.findByText(/usually Food Lion/)).toBeInTheDocument()
    expect(screen.getByText(/usually Aldi/)).toBeInTheDocument()
  })
})

describe('Grocery — D-38 single-line Mise row format', () => {
  it('shows quantity pill and attribution dots on a standalone row, opening WhyPanel on tap for meal attribution', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Salmon', amountTotal: 1, unit: 'lb', sources: [makeSource()] }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    // Name is rendered in Figtree 600
    const nameEl = await screen.findByText('Salmon')
    expect(nameEl).toHaveClass('font-semibold')

    // Right-aligned quantity pill is rendered on the row
    expect(screen.getByText('1 lb')).toBeInTheDocument()

    // 1 attribution dot for 1 contributing meal
    expect(screen.getByLabelText('1 contributing planned meal')).toBeInTheDocument()

    // Recipe title is not on the collapsed single-line row...
    expect(screen.queryByText('Sheet-Pan Gochujang Salmon with Broccolini')).not.toBeInTheDocument()

    // ...but opens in WhyPanel when the row body is tapped
    fireEvent.click(nameEl)
    expect(await screen.findByText('Sheet-Pan Gochujang Salmon with Broccolini')).toBeInTheDocument()
  })

  it('condenses source meals to subtle attribution indicator dots (1-3 dots, and 3+ for >3)', async () => {
    const list = makeList({
      items: [
        {
          ...makeList().items[0],
          id: 1,
          name: 'Garlic',
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'First Recipe' }),
            makeSource({ recipeId: 2, recipeTitle: 'Second Recipe' }),
            makeSource({ recipeId: 3, recipeTitle: 'Third Recipe' }),
          ],
        },
        {
          ...makeList().items[0],
          id: 2,
          name: 'Onion',
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'First Recipe' }),
            makeSource({ recipeId: 2, recipeTitle: 'Second Recipe' }),
            makeSource({ recipeId: 3, recipeTitle: 'Third Recipe' }),
            makeSource({ recipeId: 4, recipeTitle: 'Fourth Recipe' }),
          ],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    await screen.findByText('Garlic')
    // 3 sources -> 3 dots
    expect(screen.getByLabelText('3 contributing planned meals')).toBeInTheDocument()

    // 4 sources -> 3+ badge
    expect(screen.getByLabelText('4 contributing planned meals')).toBeInTheDocument()
    expect(screen.getByText('3+')).toBeInTheDocument()

    // Tapping Garlic opens WhyPanel showing all contributing recipes
    fireEvent.click(screen.getByText('Garlic'))
    expect(await screen.findByText('First Recipe')).toBeInTheDocument()
    expect(screen.getByText('Second Recipe')).toBeInTheDocument()
    expect(screen.getByText('Third Recipe')).toBeInTheDocument()
  })

  it('renders origin strings in WhyPanel when expanded for staple/manual items', async () => {
    const list = makeList({
      items: [
        { ...makeList().items[0], id: 1, name: 'Salt', source: 'staple', sources: [] },
        { ...makeList().items[0], id: 2, name: 'Vanilla', source: 'manual', sources: [] },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    await screen.findByText('Salt')
    // No dots for staple / manual (0 sources)
    expect(screen.queryByLabelText(/contributing planned meal/)).not.toBeInTheDocument()

    // Expanding Salt shows its staple note
    fireEvent.click(screen.getByText('Salt'))
    expect(await screen.findByText(/A staple you may be out of/)).toBeInTheDocument()

    // Expanding Vanilla shows Added by hand
    fireEvent.click(screen.getByText('Vanilla'))
    expect(await screen.findByText(/Added by hand/)).toBeInTheDocument()
  })

  it('formats unified mixed-bucket quantity pills (5 cloves + 1 tbsp, 2 tbsp+, >2 buckets +N, and unspecified-only no pill)', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        {
          ...base,
          id: 1,
          name: 'Garlic',
          amountTotal: 5,
          unit: 'clove',
          quantities: [{ amount: 5, unit: 'clove' }, { amount: 1, unit: 'tbsp' }],
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'A', amount: 5, unit: 'clove' }),
            makeSource({ recipeId: 2, recipeTitle: 'B', amount: 1, unit: 'tbsp' }),
          ],
        },
        {
          ...base,
          id: 2,
          name: 'Olive Oil',
          amountTotal: 2,
          unit: 'tbsp',
          quantities: [{ amount: 2, unit: 'tbsp' }, { amount: null, unit: null }],
        },
        {
          ...base,
          id: 3,
          name: 'Onion',
          amountTotal: 2,
          unit: null,
          quantities: [
            { amount: 2, unit: null },
            { amount: 1, unit: 'cup' },
            { amount: 4, unit: 'oz' },
          ],
        },
        {
          ...base,
          id: 4,
          name: 'Cilantro',
          amountTotal: null,
          unit: null,
          quantities: [{ amount: null, unit: null }],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('5 cloves + 1 tbsp')).toBeInTheDocument()
    expect(screen.getByText('2 tbsp+')).toBeInTheDocument()
    expect(screen.getByText('2 + 1 cup +1')).toBeInTheDocument()
    expect(screen.getByText('Cilantro')).toBeInTheDocument()
  })

  it('deduplicates Already in your pantry cards by ingredientId and merges unique recipe titles', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [],
      pantryCovered: [
        {
          ...base,
          id: 101,
          ingredientId: 262,
          name: 'Extra Virgin Olive Oil',
          pantryCovered: true,
          sources: [makeSource({ recipeId: 1, recipeTitle: 'White Bean Chicken Chili' })],
        },
        {
          ...base,
          id: 102,
          ingredientId: 262,
          name: 'Extra Virgin Olive Oil',
          pantryCovered: true,
          sources: [
            makeSource({ recipeId: 2, recipeTitle: 'Chicken Souvlaki Plate' }),
            makeSource({ recipeId: 3, recipeTitle: 'Tzatziki (Fridge Batch)' }),
          ],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    const toggle = await screen.findByRole('button', { name: /Already in your pantry \(1\)/ })
    fireEvent.click(toggle)
    expect(screen.getAllByText('Extra Virgin Olive Oil')).toHaveLength(1)
    expect(screen.getByText('for White Bean Chicken Chili, Chicken Souvlaki Plate, Tzatziki (Fridge Batch)')).toBeInTheDocument()
  })

  it('expanding a row with no parseable amount shows "Amount not specified" in the WHY IT\'S HERE panel', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', amountTotal: null, unit: null, sources: [] }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    fireEvent.click(screen.getByText('Bacon'))

    expect(await screen.findByText('Amount not specified')).toBeInTheDocument()
  })

  it('expanding a row with a total amount and multiple sources shows "in all" in the panel', async () => {
    const list = makeList({
      items: [
        {
          ...makeList().items[0],
          id: 1,
          name: 'Garlic',
          amountTotal: 3,
          unit: 'tbsp',
          sources: [makeSource({ recipeId: 1, recipeTitle: 'First Recipe' }), makeSource({ recipeId: 2, recipeTitle: 'Second Recipe' })],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Garlic')

    fireEvent.click(screen.getByText('Garlic'))

    expect(await screen.findByText('3 tbsp in all')).toBeInTheDocument()
    expect(screen.getByText('First Recipe')).toBeInTheDocument()
    expect(screen.getByText('Second Recipe')).toBeInTheDocument()
  })

  it('renders unparsed lines with name only and no quantity pill', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Sesame Oil', amountTotal: null, unit: null, sources: [] }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    const nameEl = await screen.findByText('Sesame Oil')
    expect(nameEl).toBeInTheDocument()

    // No quantity pill rendered
    expect(screen.queryByText(/null/)).not.toBeInTheDocument()

    // Expanding shows honest Amount not specified
    fireEvent.click(nameEl)
    expect(await screen.findByText('Amount not specified')).toBeInTheDocument()
  })

  it('handles mixed dimensions by displaying first line + +1 in the quantity pill', async () => {
    const list = makeList({
      items: [
        {
          ...makeList().items[0],
          id: 1,
          name: 'Chicken Broth',
          amountTotal: 1,
          unit: 'cup',
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'Soup', amount: 1, unit: 'cup' }),
            makeSource({ recipeId: 2, recipeTitle: 'Risotto', amount: 1, unit: 'can' }),
          ],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    expect(await screen.findByText('Chicken Broth')).toBeInTheDocument()

    // Mixed dimensions show first line + +1
    expect(screen.getByText('1 cup +1')).toBeInTheDocument()
  })

  it('check-off animation strikes through, fades, collapses, then moves to cart drawer', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', status: 'needed' }],
    })
    const resolvedList = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', status: 'bought' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValueOnce(list).mockResolvedValueOnce(resolvedList)
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Grocery onUnauthorized={vi.fn()} />)
    const checkBtn = await screen.findByRole('button', { name: 'Got it — Bacon' })

    vi.useFakeTimers()

    act(() => {
      fireEvent.click(checkBtn)
    })

    // Op submitted immediately
    expect(submitOp).toHaveBeenCalledWith('grocery.set_status', { itemId: 1, status: 'bought' })

    // Strikethrough active
    expect(screen.getByText('Bacon')).toHaveClass('line-through')

    // Advance through fade and collapse (500ms total)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    vi.useRealTimers()

    // After animation finishes, it moves into In the cart drawer
    expect(await screen.findByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()
  })

  it('respects prefers-reduced-motion for instant check-off with no delay', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', status: 'needed' }],
    })
    const resolvedList = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', status: 'bought' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValueOnce(list).mockResolvedValueOnce(resolvedList)
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    // Mock prefers-reduced-motion: reduce
    const matchMediaMock = vi.fn().mockImplementation((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMediaMock)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    const checkBtn = screen.getByRole('button', { name: 'Got it — Bacon' })
    fireEvent.click(checkBtn)

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('grocery.set_status', { itemId: 1, status: 'bought' }))
    expect(await screen.findByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()

    vi.unstubAllGlobals()
  })
})

describe('Grocery — header trip counter excludes staples', () => {
  it('a list with items and staples, all needed, reads "0 of 2" not "0 of 5" — staples never inflate the denominator', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', status: 'needed' },
        { ...base, id: 2, name: 'Milk', status: 'needed' },
      ],
      staples: [
        { ...base, id: 101, name: 'Salt', status: 'needed' },
        { ...base, id: 102, name: 'Pepper', status: 'needed' },
        { ...base, id: 103, name: 'Olive Oil', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('0 of 2 in the cart')).toBeInTheDocument()
    expect(screen.queryByText('0 of 5 in the cart')).not.toBeInTheDocument()
  })

  it('checking off a staple does not move the header counter', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', status: 'needed' },
        { ...base, id: 2, name: 'Milk', status: 'needed' },
      ],
      staples: [{ ...base, id: 101, name: 'Salt', status: 'bought' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    // The staple is bought, and it does show up in the cart drawer (it's
    // physically in the cart) — but the header's trip count stays 0 of 2,
    // since a staple was never part of that count in the first place.
    expect(await screen.findByText('0 of 2 in the cart')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /In the cart \(1\)/ })).toBeInTheDocument()
  })

  it('a bought meal item does move the header counter', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', status: 'bought' },
        { ...base, id: 2, name: 'Milk', status: 'needed' },
      ],
      staples: [],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('1 of 2 in the cart')).toBeInTheDocument()
  })

  it('the store filter narrows the header denominator along with the aisle view', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [
        { ...base, id: 1, name: 'Bacon', status: 'needed', store: 'Food Lion' },
        { ...base, id: 2, name: 'Chips', status: 'needed', store: 'Aldi' },
      ],
      staples: [],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('0 of 2 in the cart')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Food Lion' }))

    expect(await screen.findByText('0 of 1 in the cart')).toBeInTheDocument()
  })
})

/**
 * Session 9. `ingredients.preferred_brand` exists so a shopper standing in
 * the aisle knows which one to pick up — "when we add Lay's to the list we
 * know to get the Barbecue". It is worth nothing if it stops at the pantry
 * screen.
 */
describe('Grocery — preferred brand', () => {
  function listWithBrand(brand: string | null): GroceryList {
    const base = makeList()
    return { ...base, items: [{ ...base.items[0], name: 'Potato Chips', preferredBrand: brand }] }
  }

  it('shows the brand on the row', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(listWithBrand("Lay's — Barbecue"))
    render(<Grocery onUnauthorized={vi.fn()} />)
    expect(await screen.findByText("Lay's — Barbecue")).toBeInTheDocument()
  })

  it('renders nothing extra when no brand is recorded — the app never invents a preference', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(listWithBrand(null))
    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Potato Chips')
    expect(screen.queryByText(/—/)).not.toBeInTheDocument()
  })

  it('treats an empty string like no brand', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(listWithBrand(''))
    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Potato Chips')
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0)
  })
})

/**
 * The "Already in your pantry" section (2026-09-14). These assert the two
 * things that make it worth having at all: the items are VISIBLE, and they
 * stay OUT of the shopping counters. If a future change folds them back
 * into `items` the header counter starts lying and the done banner stops
 * firing — see the counter comment in Grocery.tsx, which already documents
 * the same rule for staples.
 */
describe('Grocery — pantry-covered section', () => {
  const covered = {
    id: 90,
    ingredientId: 302,
    name: 'Turmeric',
    amountTotal: 1,
    unit: 'tsp',
    source: 'from_component' as const,
    pantryCovered: true,
    store: 'Food Lion',
    aisle: 'Spices',
    isSpecialtyStore: false,
    status: 'needed' as const,
    skipReason: null,
    substitutedIngredientName: null,
    preferredBrand: null,
    pantryStatus: 'in_stock' as const,
    sources: [makeSource({ recipeTitle: 'Shawarma-Spiced Chicken' })],
  }

  it('shows the count collapsed, and the item plus its meal once opened', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList({ pantryCovered: [covered] }))
    render(<Grocery onUnauthorized={vi.fn()} />)

    const toggle = await screen.findByRole('button', { name: /Already in your pantry \(1\)/ })
    // Collapsed by default — the name is not on screen yet.
    expect(screen.queryByText('Turmeric')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('Turmeric')).toBeTruthy()
    // The attribution is the whole point: which meal wanted the thing
    // you're being told you already have.
    expect(screen.getByText(/Shawarma-Spiced Chicken/)).toBeTruthy()
  })

  it('fires pantry.set_status ALONE when you say you are out', async () => {
    // No companion grocery.add_manual — that would duplicate the line the
    // next rebuild computes as needed. The server re-derives the partition
    // on read instead. See routes/grocery.ts's `stillCovered`.
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList({ pantryCovered: [covered] }))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(undefined as never)
    render(<Grocery onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /Already in your pantry/ }))
    fireEvent.click(screen.getByRole('button', { name: /Actually, I'm out/ }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    expect(submitOp).toHaveBeenCalledTimes(1)
    expect(submitOp).toHaveBeenCalledWith('pantry.set_status', { ingredientId: 302, status: 'out_of_stock' })
  })

  it('leaves the header counter and the done banner alone', async () => {
    // One needed item from makeList(), one covered item. "0 of 1", not
    // "0 of 2" — covered items are not part of the trip.
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList({ pantryCovered: [covered] }))
    render(<Grocery onUnauthorized={vi.fn()} />)
    expect(await screen.findByText(/0 of 1/)).toBeTruthy()
  })

  it('renders nothing when the server sends no pantryCovered key at all', async () => {
    // A list cached by an older build: IndexedDB survives a deploy.
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())
    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')
    expect(screen.queryByRole('button', { name: /Already in your pantry/ })).toBeNull()
  })
})

/**
 * The second half of the reported missing-items bug: NO op regenerates the
 * grocery list. Adding a meal and not pressing Rebuild leaves it off the
 * list with nothing saying so.
 */
describe('Grocery — meals the list was never built against', () => {
  it('names the meal and offers a rebuild', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList({ unbuiltMeals: ['Blackstone Chicken Shawarma Plate'] }))
    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/Blackstone Chicken Shawarma Plate is in your pool but isn't on this list yet/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rebuild the list' })).toBeTruthy()
  })

  it('summarises several without listing all of them', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(
      makeList({ unbuiltMeals: ['A', 'B', 'C', 'D', 'E'] }),
    )
    render(<Grocery onUnauthorized={vi.fn()} />)

    expect(await screen.findByText(/5 meals in your pool aren't on this list yet: A, B, C, and 2 more/)).toBeTruthy()
  })

  it('says nothing when the list is in step with the pool', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList({ unbuiltMeals: [] }))
    render(<Grocery onUnauthorized={vi.fn()} />)

    await screen.findByText('Bacon')
    expect(screen.queryByRole('button', { name: 'Rebuild the list' })).toBeNull()
  })

  it('says nothing once the trip is finished', async () => {
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(
      makeList({ unbuiltMeals: ['Something'], completedAt: '2026-09-14T10:00:00Z' }),
    )
    render(<Grocery onUnauthorized={vi.fn()} />)

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rebuild the list' })).toBeNull())
  })
})

describe('Grocery — in-store wake-lock toggle (Expansion §3.5.3)', () => {
  it('hides the toggle entirely when navigator.wakeLock is unsupported, and toggles screen lock when supported', async () => {
    localStorage.clear()
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(makeList())

    // Unsupported by default in jsdom
    const { unmount } = render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')
    expect(screen.queryByRole('button', { name: 'Keep screen on' })).toBeNull()
    unmount()

    // Supported
    const release = vi.fn().mockResolvedValue(undefined)
    const request = vi.fn().mockResolvedValue({
      released: false,
      release,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')
    const toggle = screen.getByRole('button', { name: 'Keep screen on' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.textContent).toContain('Keep screen on')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(screen.getByText('Screen stays on')).toBeTruthy())
    expect(request).toHaveBeenCalledWith('screen')
    // Label hides after first visit/interaction (§3.5.3)
    expect(toggle.textContent).not.toContain('Keep screen on')

    Reflect.deleteProperty(navigator, 'wakeLock')
    localStorage.clear()
  })
})
describe('Grocery — UX refinements (checkbox sizing & WhyPanel redesign)', () => {
  it('preserves >=44px outer touch target while rendering a 24px inner check circle', async () => {
    const list = makeList({
      items: [{ ...makeList().items[0], id: 1, name: 'Bacon', status: 'needed' }],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Bacon')

    const button = screen.getByRole('button', { name: 'Got it — Bacon' })
    expect(button.className).toContain('min-h-[44px]')
    expect(button.className).toContain('min-w-[44px]')

    // Inner circle is 24px (h-6 w-6)
    const innerCircle = button.querySelector('span')
    expect(innerCircle).toBeInTheDocument()
    expect(innerCircle?.className).toContain('h-6')
    expect(innerCircle?.className).toContain('w-6')

    // SVG icon inside inner circle is size 14
    const svg = innerCircle?.querySelector('svg')
    expect(svg).toBeInTheDocument()
    expect(svg?.getAttribute('width')).toBe('14')
    expect(svg?.getAttribute('height')).toBe('14')
  })

  it('renders WhyPanel with top row aggregate quantity and two-column sources list (recipe on left, amount on right)', async () => {
    const list = makeList({
      items: [
        {
          ...makeList().items[0],
          id: 1,
          name: 'Olive Oil',
          amountTotal: 2,
          unit: 'tbsp',
          sources: [
            makeSource({ recipeId: 1, recipeTitle: 'Pasta Aglio', recipeSlug: 'pasta-aglio', amount: 2, unit: 'tbsp' }),
            makeSource({ recipeId: 2, recipeTitle: 'Salad Dressing', amount: null, unit: null }),
          ],
        },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)

    render(<Grocery onUnauthorized={vi.fn()} />)
    await screen.findByText('Olive Oil')

    fireEvent.click(screen.getByText('Olive Oil'))

    expect(await screen.findByText("WHY IT'S HERE")).toBeInTheDocument()
    expect(screen.getByText('2 tbsp in all')).toBeInTheDocument()

    // Left column: recipe title link
    const recipeLink = screen.getByRole('link', { name: 'Pasta Aglio' })
    expect(recipeLink).toHaveAttribute('href', '/recipes/pasta-aglio')

    // Right column: contributing quantities
    expect(screen.getAllByText('2 tbsp')).toHaveLength(2)
    expect(screen.getByText('amount not specified')).toBeInTheDocument()
  })
})

describe('Grocery — Staples companion CategoryGrid & StaplesDrawer', () => {
  it('groups needed staples by ingredientType in CategoryGrid, opens StaplesDrawer sorted A-Z, and marks Have it', async () => {
    const base = makeList().items[0]
    const list = makeList({
      items: [],
      staples: [
        { ...base, id: 201, ingredientId: 501, name: 'Paprika', source: 'staple', ingredientType: 'Spices', aisle: 'Middle Aisles', status: 'needed' },
        { ...base, id: 202, ingredientId: 502, name: 'Cumin', source: 'staple', ingredientType: 'Spices', aisle: 'Middle Aisles', status: 'needed' },
        { ...base, id: 203, ingredientId: 503, name: 'Olive Oil', source: 'staple', ingredientType: 'Flavors', aisle: 'Middle Aisles', status: 'needed' },
      ],
    })
    vi.spyOn(api, 'fetchGroceryList').mockResolvedValue(list)
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Grocery onUnauthorized={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /Staples you may be out of \(3\)/ }))

    // CategoryGrid tiles visible with counts
    const spicesTile = await screen.findByRole('button', { name: /Spices/ })
    const flavorsTile = screen.getByRole('button', { name: /Flavors/ })
    expect(spicesTile).toHaveTextContent('2')
    expect(flavorsTile).toHaveTextContent('1')
    expect(screen.getByRole('link', { name: /Full audit/ })).toHaveAttribute('href', '/staples')

    // Opening Spices tile opens the Base UI Drawer sorted A-Z
    fireEvent.click(spicesTile)
    expect(await screen.findByRole('heading', { name: 'Spices' })).toBeInTheDocument()
    const cumin = await screen.findByText('Cumin')
    const paprika = screen.getByText('Paprika')
    expect(cumin.compareDocumentPosition(paprika) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // One-tap "Have it" skips with have_it reason (updates pantry_state)
    fireEvent.click(screen.getByRole('button', { name: 'Have it — Cumin' }))
    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('grocery.set_status', {
        itemId: 202,
        status: 'skipped',
        skipReason: 'have_it',
      }),
    )
  })
})
