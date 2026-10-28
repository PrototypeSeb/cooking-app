import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NutritionGapsSheet } from './NutritionGapsSheet'
import type { RecipeNutrition } from '../lib/api'

describe('NutritionGapsSheet', () => {
  const completeNutrition: RecipeNutrition = {
    servings: 4,
    perServing: { kcal: 500, proteinG: 30, carbsG: 40, fatG: 20, fiberG: 5 },
    total: { kcal: 2000, proteinG: 120, carbsG: 160, fatG: 80, fiberG: 20 },
    coverage: {
      counted: 5,
      eligible: 5,
      status: 'complete',
      gaps: [],
      excludedComponents: [],
    },
  }

  const partialNutrition: RecipeNutrition = {
    servings: 4,
    perServing: { kcal: 540, proteinG: 38, carbsG: 45, fatG: 22, fiberG: 6 },
    total: { kcal: 2160, proteinG: 152, carbsG: 180, fatG: 88, fiberG: 24 },
    coverage: {
      counted: 7,
      eligible: 9,
      status: 'partial',
      gaps: [
        { name: 'Parmesan', ingredientId: 112, reason: 'no_nutrition' },
        { name: 'Olive oil', ingredientId: 77, reason: 'no_amount' },
      ],
      excludedComponents: ['Ragù'],
    },
  }

  const insufficientNutrition: RecipeNutrition = {
    servings: 4,
    perServing: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
    total: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
    coverage: {
      counted: 1,
      eligible: 4,
      status: 'insufficient',
      gaps: [
        { name: 'Wild Mushrooms', ingredientId: 88, reason: 'no_weight_for_unit' },
        { name: 'Mystery Leaf', ingredientId: null, reason: 'unlinked' },
        { name: 'Spices', ingredientId: 99, reason: 'unparsed_unit' },
      ],
      excludedComponents: [],
    },
  }

  it('renders 100% complete state without gaps', () => {
    const onClose = vi.fn()
    render(
      <NutritionGapsSheet
        recipeTitle="Simple Roast Chicken"
        recipeSlug="simple-roast-chicken"
        nutrition={completeNutrition}
        onClose={onClose}
      />,
    )

    expect(screen.getByText('100% complete')).toBeInTheDocument()
    expect(screen.getByText('All ingredients accounted for')).toBeInTheDocument()
    expect(screen.getByText(/All 5 non-optional ingredients have verified amounts/)).toBeInTheDocument()
    expect(screen.queryByText(/Missing data/)).not.toBeInTheDocument()
  })

  it('renders partial coverage with missing data action links and excluded components', () => {
    const onClose = vi.fn()
    render(
      <NutritionGapsSheet
        recipeTitle="Pasta al Forno"
        recipeSlug="pasta-al-forno"
        nutrition={partialNutrition}
        components={[{ slug: 'ragu', title: 'Ragù' }]}
        onClose={onClose}
      />,
    )

    expect(screen.getByText('Partial data')).toBeInTheDocument()
    expect(screen.getByText('7 of 9 ingredients counted')).toBeInTheDocument()

    // Gaps
    expect(screen.getByText('Missing data (2)')).toBeInTheDocument()
    expect(screen.getByText('Parmesan')).toBeInTheDocument()
    expect(screen.getByText('Missing nutrition data')).toBeInTheDocument()
    const addNutritionLink = screen.getByRole('link', { name: /Add nutrition/ })
    expect(addNutritionLink).toHaveAttribute('href', '/ingredients/112/edit')

    expect(screen.getByText('Olive oil')).toBeInTheDocument()
    expect(screen.getByText('Amount not specified')).toBeInTheDocument()
    const addAmountLink = screen.getByRole('link', { name: /Add amount/ })
    expect(addAmountLink).toHaveAttribute('href', '/recipes/pasta-al-forno/edit')

    // Excluded components
    expect(screen.getByText('Excluded components')).toBeInTheDocument()
    expect(screen.getByText(/Doesn't include/)).toHaveTextContent("Doesn't include Ragù. See its own card for separate nutrition.")
    const viewComponentLink = screen.getByRole('link', { name: /View/ })
    expect(viewComponentLink).toHaveAttribute('href', '/recipes/ragu')
  })

  it('renders insufficient coverage and handles unit weight, unlinked, and unparsed gaps', () => {
    const onClose = vi.fn()
    render(
      <NutritionGapsSheet
        recipeTitle="Mushroom Medley"
        recipeSlug="mushroom-medley"
        nutrition={insufficientNutrition}
        onClose={onClose}
      />,
    )

    expect(screen.getByText('Not enough data yet')).toBeInTheDocument()
    expect(screen.getByText(/Less than half of the ingredients have complete data/)).toBeInTheDocument()

    // Missing data gaps
    expect(screen.getByText('Wild Mushrooms')).toBeInTheDocument()
    const addWeightLink = screen.getByRole('link', { name: /Add unit weight/ })
    expect(addWeightLink).toHaveAttribute('href', '/ingredients/88/edit')

    expect(screen.getByText('Mystery Leaf')).toBeInTheDocument()
    const linkIngLink = screen.getByRole('link', { name: /Link ingredient/ })
    expect(linkIngLink).toHaveAttribute('href', '/cleanup')

    expect(screen.getByText('Spices')).toBeInTheDocument()
    const editRecipeLink = screen.getByRole('link', { name: /Edit recipe/ })
    expect(editRecipeLink).toHaveAttribute('href', '/recipes/mushroom-medley/edit')
  })

  it('closes when clicking the close button or Done button', () => {
    const onClose = vi.fn()
    render(
      <NutritionGapsSheet
        recipeTitle="Simple Roast Chicken"
        recipeSlug="simple-roast-chicken"
        nutrition={completeNutrition}
        onClose={onClose}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

