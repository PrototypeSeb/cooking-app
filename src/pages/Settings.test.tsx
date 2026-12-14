import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Settings } from './Settings'
import * as api from '../lib/api'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Settings — Hub Cards and Refresh', () => {
  it('renders hub cards and supports both card-level and section-level refresh', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
    vi.spyOn(api, 'fetchSettings').mockResolvedValue({ rotation: [], settings: {} })
    const fetchCleanup = vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue({
      totals: { groups: 12, lines: 20, suggested: 5, undecided: 7 },
      groups: [],
    })
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 3, identical: 0, vague: 1 },
      truncated: false,
      pairs: [],
    })
    const fetchGaps = vi.spyOn(api, 'fetchRecipeGaps').mockResolvedValue({
      totals: { photo: 1, steps: 0, source: 0, mealType: 0, cuisine: 0, cookTime: 0, ingredients: 0 },
      recipes: [
        {
          recipeId: 1,
          title: 'Recipe A',
          slug: 'recipe-a',
          isComponent: false,
          gaps: { photo: true, steps: false, source: false, mealType: false, cuisine: false, cookTime: false, ingredients: false },
        },
      ],
    })
    const fetchPantry = vi.spyOn(api, 'fetchPantry').mockResolvedValue({
      categories: [
        {
          name: 'Spices',
          inStock: 0,
          low: 0,
          outOfStock: 1,
          probablyOut: 0,
          items: [
            {
              ingredientId: 1,
              name: 'Pepper',
              status: 'out_of_stock',
              lastPurchasedAt: null,
              lastAuditedAt: null,
              manualOverride: false,
              sourcingType: 'Auto-Trigger',
              usageFrequency: null,
              defaultStore: null,
              preferredBrand: null,
              probablyOut: false,
            },
          ],
        },
      ],
      overdue: [],
      components: [],
      settings: {},
    })

    render(<Settings onUnauthorized={vi.fn()} />)

    expect(await screen.findByText("FILL IN WHAT'S MISSING")).toBeInTheDocument()
    expect(screen.getByText('Ingredient cleanup')).toBeInTheDocument()
    expect(screen.getByText("What's missing from recipes")).toBeInTheDocument()
    expect(screen.getByText('Staples pass')).toBeInTheDocument()

    // 1. Test individual card refresh on "Ingredient cleanup"
    const cleanupRefreshBtn = screen.getByRole('button', { name: 'Refresh Ingredient cleanup' })
    expect(cleanupRefreshBtn).toBeInTheDocument()

    fetchCleanup.mockResolvedValueOnce({
      totals: { groups: 10, lines: 15, suggested: 4, undecided: 6 },
      groups: [],
    })
    fireEvent.click(cleanupRefreshBtn)

    await waitFor(() => expect(fetchCleanup).toHaveBeenCalledTimes(2))
    expect(await screen.findByText("10 recipe lines aren't linked to an ingredient yet")).toBeInTheDocument()

    // 2. Test section-level refresh button
    const allHubRefreshBtn = screen.getByRole('button', { name: 'Refresh hub cards' })
    expect(allHubRefreshBtn).toBeInTheDocument()

    fireEvent.click(allHubRefreshBtn)
    await waitFor(() => {
      expect(fetchCleanup).toHaveBeenCalledTimes(3)
      expect(fetchGaps).toHaveBeenCalledTimes(2)
      expect(fetchPantry).toHaveBeenCalledTimes(2)
    })
  })

  it('uses singular grammar for count of 1 and wires Sign out to logout()', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
    vi.spyOn(api, 'fetchSettings').mockResolvedValue({ rotation: [], settings: {} })
    vi.spyOn(api, 'fetchCleanupQueue').mockResolvedValue({
      totals: { groups: 1, lines: 1, suggested: 1, undecided: 0 },
      groups: [],
    })
    vi.spyOn(api, 'fetchDuplicateIngredients').mockResolvedValue({
      totals: { pairs: 0, identical: 0, vague: 0 },
      truncated: false,
      pairs: [],
    })
    vi.spyOn(api, 'fetchRecipeGaps').mockResolvedValue({
      totals: { photo: 1, steps: 0, source: 0, mealType: 0, cuisine: 0, cookTime: 0, ingredients: 0 },
      recipes: [
        {
          recipeId: 1,
          title: 'Recipe A',
          slug: 'recipe-a',
          isComponent: false,
          gaps: { photo: true, steps: false, source: false, mealType: false, cuisine: false, cookTime: false, ingredients: false },
        },
      ],
    })
    vi.spyOn(api, 'fetchPantry').mockResolvedValue({
      categories: [
        {
          name: 'Spices',
          inStock: 0,
          low: 0,
          outOfStock: 1,
          probablyOut: 0,
          items: [
            {
              ingredientId: 1,
              name: 'Pepper',
              status: 'out_of_stock',
              lastPurchasedAt: null,
              lastAuditedAt: null,
              manualOverride: false,
              sourcingType: 'Auto-Trigger',
              usageFrequency: null,
              defaultStore: null,
              preferredBrand: null,
              probablyOut: false,
            },
          ],
        },
      ],
      overdue: [],
      components: [],
      settings: {},
    })
    const logoutSpy = vi.spyOn(api, 'logout').mockResolvedValue(undefined)

    render(<Settings onUnauthorized={vi.fn()} />)

    expect(await screen.findByText("1 recipe line isn't linked to an ingredient yet")).toBeInTheDocument()
    expect(screen.getByText('1 recipe needs something')).toBeInTheDocument()
    expect(screen.getByText('1 staple is marked out of stock')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(logoutSpy).toHaveBeenCalledTimes(1))
  })
})
