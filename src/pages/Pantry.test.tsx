import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Pantry } from './Pantry'
import * as api from '../lib/api'
import type { Pantry as PantryData, PantryItem } from '../lib/api'

function item(overrides: Partial<PantryItem> = {}): PantryItem {
  return {
    ingredientId: 1,
    name: 'Almonds',
    status: 'in_stock',
    lastPurchasedAt: null,
    lastAuditedAt: null,
    manualOverride: false,
    sourcingType: null,
    usageFrequency: null,
    defaultStore: null,
    preferredBrand: null,
    probablyOut: false,
    ...overrides,
  }
}

function makePantry(items: PantryItem[]): PantryData {
  return {
    categories: [
      {
        name: 'Baking',
        inStock: items.filter((i) => i.status === 'in_stock').length,
        low: items.filter((i) => i.status === 'low').length,
        outOfStock: items.filter((i) => i.status === 'out_of_stock').length,
        probablyOut: 0,
        items,
      },
    ],
    overdue: [],
    components: [],
    settings: {},
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

// Categories collapse by default (§6.6) — every test opens "Baking" first.
async function openCategory() {
  fireEvent.click(await screen.findByRole('button', { name: /Baking/ }))
}

describe('Pantry — compact symbol status control', () => {
  it('exposes a real accessible name ("Have it" / "Running low" / "Out") for every status control, not symbol-only', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: /Have it/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Running low/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Out/ })).toBeInTheDocument()
    // The label carries the ingredient name too, for context.
    expect(screen.getByRole('button', { name: /Have it.*Almonds/ })).toBeInTheDocument()
  })

  it('tapping a control submits pantry.set_status with the ingredient id and the tapped status', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 42, name: 'Almonds', status: 'in_stock' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    fireEvent.click(screen.getByRole('button', { name: /Running low/ }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('pantry.set_status', { ingredientId: 42, status: 'low' }),
    )
  })

  it('marks the currently-set status control with aria-pressed=true and the others false', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds', status: 'low' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: /Have it/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: /Running low/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Out/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('renders a long ingredient name in full in the expanded detail panel', async () => {
    const longName = 'Unsweetened Small-Batch Roasted Almond Milk, Original'
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: longName })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    // Collapsed: the row's own toggle button carries the full name (CSS
    // truncation only, never a shortened string in the DOM).
    expect(screen.getAllByText(longName)).toHaveLength(1)

    // The row's own toggle is the only button still collapsed at this point
    // (the category header is already open) — select by that rather than
    // by name, since the status controls' aria-labels also contain the
    // full ingredient name and would make a name-based query ambiguous.
    fireEvent.click(screen.getByRole('button', { expanded: false }))

    // Expanded: the detail panel restates it a second time, in full.
    expect(screen.getAllByText(longName)).toHaveLength(2)
  })
})
