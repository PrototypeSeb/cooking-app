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
