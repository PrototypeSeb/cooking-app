import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Pantry } from './Pantry'
import * as api from '../lib/api'
import type { Pantry as PantryData, PantryComponent, PantryItem } from '../lib/api'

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

function component(overrides: Partial<PantryComponent> = {}): PantryComponent {
  return {
    recipeId: 100,
    slug: 'barbacoa',
    title: 'Barbacoa',
    inStock: true,
    expired: false,
    madeAt: null,
    expiresAt: null,
    keepsDays: null,
    ...overrides,
  }
}

function makePantry(items: PantryItem[], components: PantryComponent[] = []): PantryData {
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
    components,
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

describe('Pantry — Fridge & Freezer stock control', () => {
  it('renders the title as a link and a separate stock control — never nested inside it', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([], [component({ title: 'Barbacoa' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)

    const link = await screen.findByRole('link', { name: 'Barbacoa' })
    expect(link).toHaveAttribute('href', '/recipes/barbacoa')
    const inStockButton = screen.getByRole('button', { name: 'In stock — Barbacoa' })
    // Sibling, not descendant: an interactive control inside an <a> is
    // invalid HTML and made controls unreachable on some mobile browsers.
    expect(link.contains(inStockButton)).toBe(false)
    expect(inStockButton.contains(link)).toBe(false)
  })

  it('marking it used up submits component.set_stock with inStock: false', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([], [component({ recipeId: 7, title: 'Barbacoa' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Pantry onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Used up — Barbacoa' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('component.set_stock', { recipeId: 7, inStock: false }))
  })

  it('the in-stock control is a no-op — it never re-submits for a component already in stock', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([], [component({ recipeId: 7, title: 'Barbacoa', inStock: true })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Pantry onUnauthorized={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'In stock — Barbacoa' }))

    expect(submitOp).not.toHaveBeenCalled()
  })

  it('marks the in-stock control aria-pressed and the used-up control not', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([], [component({ title: 'Barbacoa', inStock: true })]))

    render(<Pantry onUnauthorized={vi.fn()} />)

    expect(await screen.findByRole('button', { name: 'In stock — Barbacoa' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Used up — Barbacoa' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('Pantry — reaching the ingredient editor', () => {
  it("an ingredient row's expanded panel links to its dedicated editor", async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 88, name: 'Almonds' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()
    fireEvent.click(screen.getByRole('button', { expanded: false }))

    expect(screen.getByRole('link', { name: 'Edit ingredient' })).toHaveAttribute('href', '/ingredients/88/edit')
  })
})
