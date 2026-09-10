import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecipePickerSheet } from './RecipePickerSheet'
import * as api from '../lib/api'
import type { RecipeSummary } from '../lib/api'

/**
 * Rewritten for session 9's revival as Pick's inline "Search" section (see
 * RecipePickerSheet.tsx's header for the full history). The modal-sizing
 * suite this replaces (visualViewport-driven overlay/sheet dimensions) is
 * gone along with the modal itself — there's no backdrop or fixed sheet
 * left to size. What's new here: no fixed `slot` prop, each row infers its
 * own slot and reports it back via `onAdded(recipe, slot)`.
 */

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

describe('RecipePickerSheet — inline, no modal chrome', () => {
  it('renders as a plain section with no fixed backdrop', () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    const { container } = render(<RecipePickerSheet onAdded={vi.fn()} />)

    expect(container.querySelector('.fixed')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search recipes to add…')).toBeInTheDocument()
  })
})

describe('RecipePickerSheet — empty query', () => {
  /**
   * This used to fall back to the twelve most recently added recipes.
   * That was right for the modal sheet it once was; as the planner's
   * first section it was twelve rows of chrome above 'Current plan'
   * answering a question nobody asked here.
   */
  it('shows nothing until a query is typed — this section is for a recipe you already have in mind', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([
      recipe({ id: 1, title: 'Old One', createdAt: '2026-01-01T00:00:00.000Z' }),
      recipe({ id: 2, title: 'New One', createdAt: '2026-06-01T00:00:00.000Z' }),
    ])

    render(<RecipePickerSheet onAdded={vi.fn()} />)

    expect(await screen.findByText('Type a recipe you already want.')).toBeInTheDocument()
    expect(screen.queryByText('Recently added')).not.toBeInTheDocument()
    expect(screen.queryByText('New One')).not.toBeInTheDocument()
  })

  it('typing filters the library by title, and still excludes components', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([
      recipe({ id: 1, title: 'Tacos' }),
      recipe({ id: 2, title: 'Pizza' }),
      recipe({ id: 3, title: 'Taco Seasoning', isComponent: true }),
    ])

    render(<RecipePickerSheet onAdded={vi.fn()} />)
    await screen.findByText('Type a recipe you already want.')

    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'tac' } })

    expect(await screen.findByText('Tacos')).toBeInTheDocument()
    expect(screen.queryByText('Pizza')).not.toBeInTheDocument()
    expect(screen.queryByText('Taco Seasoning')).not.toBeInTheDocument()
  })
})

/**
 * Multi-add (carried over from the sheet era): checking a row adds that
 * recipe without removing it from the list, so several meals can be added
 * from one visit to this section.
 */
describe('RecipePickerSheet — multi-add checkboxes', () => {
  it('checking a row submits plan.add_entry with the recipe id and its inferred slot', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos', mealType: 'Main' })])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const onAdded = vi.fn()

    render(<RecipePickerSheet onAdded={onAdded} />)
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'a' } })
    await screen.findByText('Tacos')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))

    await screen.findByText('Added')
    expect(submitOp).toHaveBeenCalledWith('plan.add_entry', { recipeId: 1, slot: 'dinner', assignedDate: null })
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ id: 1, title: 'Tacos' }), 'dinner')
    // Nothing here to close — the section is still fully present.
    expect(screen.getByPlaceholderText('Search recipes to add…')).toBeInTheDocument()
  })

  it('each row picks its own slot via inferSlot — a Breakfast recipe goes to breakfast, a Main to dinner, in the same list', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([
      recipe({ id: 1, title: 'Pancakes', mealType: 'Breakfast' }),
      recipe({ id: 2, title: 'Roast Chicken', mealType: 'Main' }),
    ])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet onAdded={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'a' } })
    await screen.findByText('Pancakes')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Pancakes' }))
    await screen.findAllByText('Added')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Roast Chicken' }))
    await screen.findAllByText('Added')

    expect(submitOp).toHaveBeenNthCalledWith(1, 'plan.add_entry', { recipeId: 1, slot: 'breakfast', assignedDate: null })
    expect(submitOp).toHaveBeenNthCalledWith(2, 'plan.add_entry', { recipeId: 2, slot: 'dinner', assignedDate: null })
  })

  it('a component recipe would infer batch_prep, but components never appear in the results to begin with', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Marinade', isComponent: true })])

    render(<RecipePickerSheet onAdded={vi.fn()} />)
    await screen.findByText('Type a recipe you already want.')

    expect(screen.queryByText('Marinade')).not.toBeInTheDocument()
  })

  it('a checked row still reads checked after the query changes and it re-appears in results', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' }), recipe({ id: 2, title: 'Pizza' })])
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet onAdded={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'a' } })
    await screen.findByText('Tacos')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')

    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'piz' } })
    await screen.findByText('Pizza')
    expect(screen.queryByRole('checkbox', { name: 'Tacos' })).not.toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'tac' } })
    const tacosRow = await screen.findByRole('checkbox', { name: 'Tacos' })
    expect(tacosRow).toHaveAttribute('aria-checked', 'true')
  })

  it('a checked row cannot be unchecked (one-way, since add_entry never returns the new entry id to undo)', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' })])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<RecipePickerSheet onAdded={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'a' } })
    await screen.findByText('Tacos')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))
    await screen.findByText('Added')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))

    expect(screen.getByRole('checkbox', { name: 'Tacos' })).toHaveAttribute('aria-checked', 'true')
    expect(submitOp).toHaveBeenCalledTimes(1)
  })

  it('leaves the row unchecked when the write fails, rather than lying about it', async () => {
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([recipe({ id: 1, title: 'Tacos' })])
    vi.spyOn(api, 'submitOp').mockResolvedValue(false)
    const onAdded = vi.fn()

    render(<RecipePickerSheet onAdded={onAdded} />)
    fireEvent.change(screen.getByPlaceholderText('Search recipes to add…'), { target: { value: 'a' } })
    await screen.findByText('Tacos')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tacos' }))

    await screen.findByRole('checkbox', { name: 'Tacos' })
    expect(screen.getByRole('checkbox', { name: 'Tacos' })).toHaveAttribute('aria-checked', 'false')
    expect(onAdded).not.toHaveBeenCalled()
  })
})
