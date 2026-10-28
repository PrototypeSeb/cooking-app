import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecipeGaps } from './RecipeGaps'
import * as api from '../lib/api'
import type { RecipeGapQueue } from '../lib/api'

afterEach(() => {
  vi.restoreAllMocks()
})

const sampleQueue: RecipeGapQueue = {
  totals: {
    photo: 1,
    steps: 0,
    source: 0,
    mealType: 0,
    cuisine: 0,
    cookTime: 0,
    ingredients: 0,
  },
  recipes: [
    {
      recipeId: 1,
      title: 'Tacos',
      slug: 'tacos',
      isComponent: false,
      gaps: {
        photo: true,
        steps: false,
        source: false,
        mealType: false,
        cuisine: false,
        cookTime: false,
        ingredients: false,
      },
    },
  ],
}

describe('RecipeGaps', () => {
  it('renders recipe gaps and header refresh button reloads data', async () => {
    const fetchGaps = vi.spyOn(api, 'fetchRecipeGaps').mockResolvedValue(sampleQueue)

    render(<RecipeGaps onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('What is missing')).toBeInTheDocument()
    expect(screen.getByText('Tacos')).toBeInTheDocument()
    expect(fetchGaps).toHaveBeenCalledTimes(1)

    const refreshBtn = screen.getByRole('button', { name: 'Refresh recipe gaps' })
    expect(refreshBtn).toBeInTheDocument()

    const updatedQueue: RecipeGapQueue = {
      totals: {
        photo: 1,
        steps: 0,
        source: 0,
        mealType: 0,
        cuisine: 0,
        cookTime: 0,
        ingredients: 0,
      },
      recipes: [
        {
          recipeId: 2,
          title: 'Enchiladas',
          slug: 'enchiladas',
          isComponent: false,
          gaps: {
            photo: true,
            steps: false,
            source: false,
            mealType: false,
            cuisine: false,
            cookTime: false,
            ingredients: false,
          },
        },
      ],
    }
    fetchGaps.mockResolvedValueOnce(updatedQueue)
    fireEvent.click(refreshBtn)

    await waitFor(() => expect(fetchGaps).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Enchiladas')).toBeInTheDocument()
  })
})
