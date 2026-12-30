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
  it('exposes a real accessible name ("Have it" / "Out") for both status controls, not symbol-only', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: /Have it/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Out/ })).toBeInTheDocument()
    // The label carries the ingredient name too, for context.
    expect(screen.getByRole('button', { name: /Have it.*Almonds/ })).toBeInTheDocument()
  })

  /**
   * The third state went away on 2026-09-10 — it cost a column of row
   * width and produced identical grocery lists, since generate.ts only
   * ever asks whether something is in stock.
   */
  it('offers exactly two states — no "Running low" control', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.queryByRole('button', { name: /Running low/ })).not.toBeInTheDocument()
  })

  it('tapping a control submits pantry.set_status with the ingredient id and the tapped status', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 42, name: 'Almonds', status: 'in_stock' })]))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    fireEvent.click(screen.getByRole('button', { name: /^Out/ }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('pantry.set_status', { ingredientId: 42, status: 'out_of_stock' }),
    )
  })

  it('marks the currently-set status control with aria-pressed=true and the other false', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds', status: 'in_stock' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: /Have it/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Out/ })).toHaveAttribute('aria-pressed', 'false')
  })

  /**
   * 'low' is still a legal schema value, and an offline write queued
   * before the binary change could still deliver one. It must render as
   * something — folded into Out, which is how the grocery list has always
   * treated it.
   */
  it('folds a legacy "low" row into Out rather than showing nothing selected', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(makePantry([item({ ingredientId: 1, name: 'Almonds', status: 'low' })]))

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: /^Out/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Out/ }).className).toContain('bg-accent-700')
    expect(screen.getByRole('button', { name: /Have it/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('uses distinct active colors for HAVE (sage) and OUT (terracotta)', async () => {
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(
      makePantry([
        item({ ingredientId: 1, name: 'Almonds', status: 'in_stock' }),
        item({ ingredientId: 2, name: 'Walnuts', status: 'out_of_stock' }),
      ]),
    )

    render(<Pantry onUnauthorized={vi.fn()} />)
    await openCategory()

    expect(screen.getByRole('button', { name: 'Have it — Almonds' }).className).toContain('bg-sage-600')
    expect(screen.getByRole('button', { name: 'Out — Walnuts' }).className).toContain('bg-accent-700')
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
describe('Pantry — CategoryGrid selector and status filter chips', () => {
  it('renders category tiles with count badges, highlights active tile border with location tint, and filters inline panel by status', async () => {
    const pantryData: PantryData = {
      categories: [
        {
          name: 'Bakery',
          inStock: 2,
          low: 0,
          outOfStock: 1,
          probablyOut: 0,
          items: [
            item({ ingredientId: 1, name: 'Sourdough' }),
            item({ ingredientId: 2, name: 'Brioche' }),
            item({ ingredientId: 3, name: 'Pita', status: 'out_of_stock' }),
          ],
        },
        {
          name: 'Vegetable',
          inStock: 1,
          low: 0,
          outOfStock: 0,
          probablyOut: 0,
          items: [item({ ingredientId: 4, name: 'Carrot' })],
        },
      ],
      overdue: [],
      components: [],
      settings: {},
    }
    vi.spyOn(api, 'fetchPantry').mockResolvedValue(pantryData)

    render(<Pantry onUnauthorized={vi.fn()} />)

    const bakeryTile = await screen.findByRole('button', { name: /Bakery/ })
    const vegTile = screen.getByRole('button', { name: /Vegetable/ })

    expect(bakeryTile).toBeInTheDocument()
    expect(bakeryTile).toHaveTextContent('3')
    expect(bakeryTile).toHaveTextContent('1 out')
    expect(vegTile).toHaveTextContent('1')

    expect(bakeryTile).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(bakeryTile)
    expect(bakeryTile).toHaveAttribute('aria-pressed', 'true')
    expect(bakeryTile).toHaveStyle({ borderColor: '#b2622d' })

    expect(screen.getByRole('heading', { level: 2, name: 'Bakery' })).toBeInTheDocument()
    expect(screen.getByText('Sourdough')).toBeInTheDocument()
    expect(screen.getByText('Brioche')).toBeInTheDocument()
    expect(screen.getByText('Pita')).toBeInTheDocument()

    // Status filter chips narrow the inline list to only out-of-stock items
    fireEvent.click(screen.getByRole('button', { name: 'Show out items (1)' }))
    expect(screen.getByText('Pita')).toBeInTheDocument()
    expect(screen.queryByText('Sourdough')).not.toBeInTheDocument()

    fireEvent.click(vegTile)
    expect(bakeryTile).toHaveAttribute('aria-pressed', 'false')
    expect(vegTile).toHaveAttribute('aria-pressed', 'true')
    expect(vegTile).toHaveStyle({ borderColor: '#7a8a5e' })
    expect(screen.getByRole('heading', { level: 2, name: 'Vegetable' })).toBeInTheDocument()
    expect(screen.getByText('Carrot')).toBeInTheDocument()
  })
})
