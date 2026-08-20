import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { EditRecipe } from './EditRecipe'
import * as api from '../lib/api'

vi.mock('../router', () => ({ navigate: vi.fn() }))

function detail(over: Partial<api.RecipeDetail> = {}): api.RecipeDetail {
  return {
    id: 5,
    slug: 'garlic-noodles',
    title: 'Garlic Noodles',
    mealType: 'Pasta/Noodle',
    cuisine: 'Chinese',
    cookTimeMinutes: 25,
    prepTimeMinutes: null,
    servings: 4,
    attributes: [],
    equipment: [],
    origin: 'Web',
    recipeVerified: false,
    isComponent: false,
    createdAt: '2026-01-01T00:00:00Z',
    timesCooked: 0,
    hasRecipe: true,
    heroImageKey: null,
    ingredientSearchBlob: '',
    notes: null,
    sourceCitation: null,
    sourceUrl: null,
    ingredients: [{ name: 'White Onion', amount: 2, unit: 'cup', prepNote: null, group: null, isOptional: false, ingredientId: 1 }],
    steps: [{ stepNumber: 1, text: 'Boil water', durationMinutes: null, isPassive: false, station: null }],
    components: [],
    ...over,
  }
}

const noop = () => {}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
})

describe('EditRecipe — loading', () => {
  it('prefills the form with the recipe’s current title, ingredients, and steps', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)
    expect(await screen.findByDisplayValue('Garlic Noodles')).toBeInTheDocument()
    // A linked ingredient's name renders read-only (see IngredientEditRow) —
    // editing it wouldn't change what it's linked to, so it's text, not an
    // input.
    expect(screen.getByText('White Onion')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Boil water')).toBeInTheDocument()
  })

  it('escalates a 401 rather than swallowing it', async () => {
    const onUnauthorized = vi.fn()
    vi.spyOn(api, 'fetchRecipeDetail').mockRejectedValue(new api.UnauthorizedError())
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={onUnauthorized} />)
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled())
  })

  it('says so honestly when the recipe is not cached offline', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockRejectedValue(new api.OfflineError())
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)
    expect(await screen.findByText(/isn't available offline/i)).toBeInTheDocument()
  })
})

describe('EditRecipe — saving', () => {
  it('fires recipe.update with the edited title, and nothing else when nothing else changed', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const titleInput = await screen.findByDisplayValue('Garlic Noodles')
    fireEvent.change(titleInput, { target: { value: 'Garlic Noodles, Extra Garlic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalled())
    const calledTypes = submitOp.mock.calls.map(([type]) => type)
    expect(calledTypes).toEqual(['recipe.update'])
    const [, payload] = submitOp.mock.calls[0]
    expect(payload.title).toBe('Garlic Noodles, Extra Garlic')
    expect(payload.recipeId).toBe(5)
  })

  it('leaves an untouched ingredient linked, and only touches the row that changed', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const amountInput = await screen.findByDisplayValue('2')
    fireEvent.change(amountInput, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('recipe.replace_ingredients', expect.anything()))
    const call = submitOp.mock.calls.find(([type]) => type === 'recipe.replace_ingredients')!
    const [, payload] = call
    const ingredients = payload.ingredients as Array<Record<string, unknown>>
    expect(ingredients).toHaveLength(1)
    expect(ingredients[0].ingredientId).toBe(1) // still linked — editing amount doesn't drop the link
    expect(ingredients[0].amount).toBe(3)
  })

  it('adding a brand-new ingredient by name sends it through newIngredients', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    fireEvent.click(await screen.findByRole('button', { name: '+ Add ingredient' }))
    const nameInput = screen.getByPlaceholderText('Ingredient name')
    fireEvent.change(nameInput, { target: { value: 'Gochujang' } })
    fireEvent.click(screen.getByRole('button', { name: 'Link…' }))
    fireEvent.change(screen.getByPlaceholderText('Search ingredients…'), { target: { value: 'Gochujang' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add “Gochujang” as a new ingredient' }))

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('recipe.replace_ingredients', expect.anything()))
    const call = submitOp.mock.calls.find(([type]) => type === 'recipe.replace_ingredients')!
    const [, payload] = call
    const newIngredients = payload.newIngredients as Array<Record<string, unknown>>
    expect(newIngredients).toEqual([{ name: 'Gochujang', containsAllergens: [] }])
    const ingredients = payload.ingredients as Array<Record<string, unknown>>
    expect(ingredients.some((i) => i.ingredientName === 'Gochujang')).toBe(true)
  })

  it('sends edited step text through recipe.replace_steps with no timeline fields attached', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const stepInput = await screen.findByDisplayValue('Boil water')
    fireEvent.change(stepInput, { target: { value: 'Boil water for 5 minutes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('recipe.replace_steps', { recipeId: 5, stepTexts: ['Boil water for 5 minutes'] }))
  })

  it('navigates back to the recipe on a successful save', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const router = await import('../router')
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const titleInput = await screen.findByDisplayValue('Garlic Noodles')
    fireEvent.change(titleInput, { target: { value: 'New Title' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/recipes/garlic-noodles'))
  })
})
