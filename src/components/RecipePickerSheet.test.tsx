import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecipePickerSheet } from './RecipePickerSheet'
import * as api from '../lib/api'
import type { RecipeSummary } from '../lib/api'

function recipe(overrides: Partial<RecipeSummary> = {}): RecipeSummary {
  return {
    id: 1,
    slug: 'r',
    title: 'Recipe',
    mealType: 'Main',
    cuisine: null,
    cookTimeMinutes: null,
    prepTimeMinutes: null,
    servings: 2,
    attributes: [],
    equipment: [],
    origin: null,
    recipeVerified: false,
    isComponent: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    timesCooked: 0,
    hasRecipe: false,
    heroImageKey: null,
    ingredientSearchBlob: '',
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('RecipePickerSheet — default list', () => {
  it('shows the most-recently-added recipes before any query is typed, instead of nothing', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([
      recipe({ id: 1, title: 'Old One', createdAt: '2026-01-01T00:00:00.000Z' }),
      recipe({ id: 2, title: 'New One', createdAt: '2026-06-01T00:00:00.000Z' }),
      recipe({ id: 3, title: 'A Component', isComponent: true, createdAt: '2026-07-01T00:00:00.000Z' }),
    ])

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)

    expect(await screen.findByText('Recently added')).toBeInTheDocument()
    expect(screen.getByText('New One')).toBeInTheDocument()
    expect(screen.getByText('Old One')).toBeInTheDocument()
    // Components are still excluded from this picker, same as search results.
    expect(screen.queryByText('A Component')).not.toBeInTheDocument()
  })

  it('a real query still overrides the default list', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)
    await screen.findByText('Recently added')

    fireEvent.change(screen.getByPlaceholderText('Search recipes…'), { target: { value: 'tac' } })

    expect(await screen.findByText('Tacos')).toBeInTheDocument()
    expect(screen.queryByText('Pizza')).not.toBeInTheDocument()
    expect(screen.queryByText('Recently added')).not.toBeInTheDocument()
  })
})

/**
 * iOS Safari keyboard-covers-the-search-field bug: the sheet must size
 * itself off `window.visualViewport` (via useVisualViewport), not the
 * layout viewport, so its header/search input stay on screen above the
 * keyboard. jsdom has no `visualViewport` at all — RecipePickerSheet's own
 * tests above implicitly cover that fallback path already, since every one
 * of them renders with no `visualViewport` present and passes. These add
 * the present-`visualViewport` case and confirm the search input itself is
 * always there to type into.
 */
describe('RecipePickerSheet — keyboard-safe sizing', () => {
  const originalVisualViewport = window.visualViewport

  afterEach(() => {
    Object.defineProperty(window, 'visualViewport', {
      value: originalVisualViewport,
      configurable: true,
    })
  })

  it('renders the search input, visible and ready to type into', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)

    expect(await screen.findByPlaceholderText('Search recipes…')).toBeInTheDocument()
  })

  it('sizes the overlay and sheet from a mocked visualViewport, e.g. a shrunk-by-keyboard height', async () => {
    const fakeVisualViewport = Object.assign(new EventTarget(), { height: 320, offsetTop: 12 })
    Object.defineProperty(window, 'visualViewport', { value: fakeVisualViewport, configurable: true })
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)
    const input = await screen.findByPlaceholderText('Search recipes…')

    // Overlay div is the search input's great-grandparent: input -> p-4 div -> sheet -> overlay.
    const overlay = input.parentElement?.parentElement?.parentElement as HTMLElement
    expect(overlay.style.top).toBe('12px')
    expect(overlay.style.height).toBe('320px')

    const sheet = input.parentElement?.parentElement as HTMLElement
    expect(sheet.style.maxHeight).toBe('256px') // 80% of the mocked 320px visual viewport
  })
})

/**
 * Multi-add (direct user feedback, phase-7-quick-wins): checking a row adds
 * that recipe to the plan without closing the sheet, so several meals can
 * be added from one "+ dinner" tap instead of re-opening the sheet each
 * time. The checkbox is deliberately one-way — see RecipePickerSheet.tsx's
 * `handleAdd` comment for why un-checking can't safely undo the add.
 */
describe('RecipePickerSheet — multi-add checkboxes', () => {
  it('checking a row submits plan.add_entry with the recipe id and slot, and does not close the sheet', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onClose = vi.fn()
    const onPicked = vi.fn()

    render(<RecipePickerSheet slot="dinner" onClose={onClose} onPicked={onPicked} />)
    await screen.findByText('Recently added')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))

    await screen.findByText('Added')
    expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 1, slot: 'dinner', assignedDate: null })
    // Sheet stays open: the search field is still in the document, and
    // neither onClose nor onPicked has fired yet.
    expect(screen.getByPlaceholderText('Search recipes…')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(onPicked).not.toHaveBeenCalled()
  })

  it('a checked row still reads checked after the query changes and it re-appears in results', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)
    await screen.findByText('Recently added')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')

    // Filter Tacos out of the results entirely.
    fireEvent.change(screen.getByPlaceholderText('Search recipes…'), { target: { value: 'piz' } })
    await screen.findByText('Pizza')
    expect(screen.queryByRole('checkbox', { name: 'Tacos' })).not.toBeInTheDocument()

    // Bring it back — it must still show as checked, keyed by recipe id,
    // not remembered by its old position in the list.
    fireEvent.change(screen.getByPlaceholderText('Search recipes…'), { target: { value: 'tac' } })
    const tacosRow = await screen.findByRole('checkbox', { name: 'Tacos' })
    expect(tacosRow).toHaveAttribute('aria-checked', 'true')
  })

  it('adding two recipes submits two ops with the correct ids', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)
    await screen.findByText('Recently added')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pizza' }))
    await screen.findAllByText('Added')

    expect(submitOp).toHaveBeenCalledTimes(2)
    expect(submitOp).toHaveBeenNthCalledWith(1, 'plan.add_entry', { recipeId: 1, slot: 'dinner', assignedDate: null })
    expect(submitOp).toHaveBeenNthCalledWith(2, 'plan.add_entry', { recipeId: 2, slot: 'dinner', assignedDate: null })
  })

  it('the dismiss button reflects the added count and calls onPicked (not onClose) once something was added', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onClose = vi.fn()
    const onPicked = vi.fn()

    render(<RecipePickerSheet slot="dinner" onClose={onClose} onPicked={onPicked} />)
    await screen.findByText('Recently added')

    // Before any add: plain "Close", dismissing calls onClose only.
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pizza' }))
    await screen.findAllByText('Added')

    const doneButton = await screen.findByRole('button', { name: 'Done (2 added)' })
    fireEvent.click(doneButton)

    expect(onPicked).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a checked row cannot be unchecked (one-way, since add_entry never returns the new entry id to undo)', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' })])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet slot="dinner" onClose={vi.fn()} onPicked={vi.fn()} />)
    await screen.findByText('Recently added')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))

    // Still checked, and no `plan.remove_entry` (or second add_entry) was sent.
    expect(screen.getByRole('checkbox', { name: 'Tacos' })).toHaveAttribute('aria-checked', 'true')
    expect(submitOp).toHaveBeenCalledTimes(1)
  })
})
