import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { EditRecipe, parseAmountInput } from './EditRecipe'
import * as api from '../lib/api'

vi.mock('../router', () => ({ navigate: vi.fn() }))

describe('parseAmountInput', () => {
  it('parses plain decimals', () => {
    expect(parseAmountInput('2')).toBe(2)
    expect(parseAmountInput('0.5')).toBe(0.5)
    expect(parseAmountInput('1.25')).toBe(1.25)
  })

  it('parses a simple fraction', () => {
    expect(parseAmountInput('1/2')).toBe(0.5)
    expect(parseAmountInput('3/4')).toBe(0.75)
  })

  it('parses a mixed a-b/c number', () => {
    expect(parseAmountInput('1 1/2')).toBe(1.5)
    expect(parseAmountInput('2 3/4')).toBe(2.75)
  })

  it('parses every documented Unicode vulgar fraction', () => {
    expect(parseAmountInput('½')).toBeCloseTo(1 / 2)
    expect(parseAmountInput('⅓')).toBeCloseTo(1 / 3)
    expect(parseAmountInput('⅔')).toBeCloseTo(2 / 3)
    expect(parseAmountInput('¼')).toBeCloseTo(1 / 4)
    expect(parseAmountInput('¾')).toBeCloseTo(3 / 4)
    expect(parseAmountInput('⅕')).toBeCloseTo(1 / 5)
    expect(parseAmountInput('⅖')).toBeCloseTo(2 / 5)
    expect(parseAmountInput('⅗')).toBeCloseTo(3 / 5)
    expect(parseAmountInput('⅘')).toBeCloseTo(4 / 5)
    expect(parseAmountInput('⅙')).toBeCloseTo(1 / 6)
    expect(parseAmountInput('⅚')).toBeCloseTo(5 / 6)
    expect(parseAmountInput('⅛')).toBeCloseTo(1 / 8)
    expect(parseAmountInput('⅜')).toBeCloseTo(3 / 8)
    expect(parseAmountInput('⅝')).toBeCloseTo(5 / 8)
    expect(parseAmountInput('⅞')).toBeCloseTo(7 / 8)
  })

  it('parses a mixed Unicode form, with and without a space', () => {
    expect(parseAmountInput('1½')).toBeCloseTo(1.5)
    expect(parseAmountInput('1 ½')).toBeCloseTo(1.5)
    expect(parseAmountInput('2¾')).toBeCloseTo(2.75)
  })

  it('returns null for empty or whitespace-only input', () => {
    expect(parseAmountInput('')).toBeNull()
    expect(parseAmountInput('   ')).toBeNull()
  })

  it('returns null rather than guessing at unparseable input, never throws', () => {
    expect(parseAmountInput('a bunch')).toBeNull()
    expect(parseAmountInput('1/0')).toBeNull() // divide by zero — refuse, don't produce Infinity
    expect(parseAmountInput('1 2 3')).toBeNull()
    expect(() => parseAmountInput('¼¼')).not.toThrow()
    expect(parseAmountInput('¼¼')).toBeNull()
  })
})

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
    // The ingredient row renders twice (a mobile card and a desktop grid
    // row, toggled by `lg:` classes jsdom doesn't evaluate) — both carry
    // the same read-only name, so two matches is correct here.
    expect(screen.getAllByText('White Onion')).toHaveLength(2)
    expect(screen.getByDisplayValue('Boil water')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Meal type' })).toHaveValue('Pasta/Noodle')
  })

  it('shows a null meal type as the blank option, not "Other" or a crash — the exact gap that surfaced this field', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ mealType: null }))
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)
    expect(await screen.findByRole('combobox', { name: 'Meal type' })).toHaveValue('')
  })

  it('keeps a legacy meal type value visible as its own option rather than silently blanking it', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ mealType: 'Batch prep' }))
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)
    expect(await screen.findByRole('combobox', { name: 'Meal type' })).toHaveValue('Batch prep')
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

  it('fires recipe.update with a changed meal type', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ mealType: null }))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const select = await screen.findByRole('combobox', { name: 'Meal type' })
    fireEvent.change(select, { target: { value: 'Main' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('recipe.update', expect.objectContaining({ mealType: 'Main' })))
  })

  it('leaves an untouched ingredient linked, and only touches the row that changed', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    // Two matches — the mobile card's amount input and the desktop grid
    // row's amount input, both bound to the same line's state (see
    // EditRecipe.tsx's header comment). Either can be edited; the change
    // reaches the same underlying `ingredientLines` entry.
    const amountInputs = await screen.findAllByDisplayValue('2')
    expect(amountInputs).toHaveLength(2)
    fireEvent.change(amountInputs[0], { target: { value: '3' } })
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
    // Two matches — mobile card + desktop grid row for the new blank line
    // (see EditRecipe.tsx's header comment on the deliberate dual layout).
    // Either one drives the same underlying line, so the first is fine.
    const nameInputs = screen.getAllByPlaceholderText('Ingredient name')
    expect(nameInputs).toHaveLength(2)
    fireEvent.change(nameInputs[0], { target: { value: 'Gochujang' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Link…' })[0])
    // The link picker itself is a single shared instance regardless of
    // which breakpoint's "Link…" button opened it (mounting it twice would
    // double-fire `searchIngredients` on every keystroke) — one match.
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

  it('seeds partLabel header lines into the step editor and preserves them across step edits', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(
      detail({
        steps: [
          { stepNumber: 1, text: 'Simmer sauce.', durationMinutes: 20, isPassive: true, station: 'stovetop', partLabel: 'Sauce' },
          { stepNumber: 2, text: 'Boil pasta.', durationMinutes: 10, isPassive: true, station: 'stovetop', partLabel: 'Pasta & bake' },
        ],
      }),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    expect(await screen.findByDisplayValue('Sauce:')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Pasta & bake:')).toBeInTheDocument()

    const stepInput = screen.getByDisplayValue('Boil pasta.')
    fireEvent.change(stepInput, { target: { value: 'Boil pasta for 10 minutes.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('recipe.replace_steps', {
        recipeId: 5,
        stepTexts: ['Sauce:', 'Simmer sauce.', 'Pasta & bake:', 'Boil pasta for 10 minutes.'],
      }),
    )
  })

  it('canonicalizes units on save and renders canonical-unit-options datalist', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(
      detail({
        ingredients: [
          { ingredientId: 1, name: 'Garlic', amount: 2, unit: 'cloves', prepNote: null, group: null, isOptional: false },
        ],
      }),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const { container } = render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)

    const unitInputs = await screen.findAllByDisplayValue('cloves')
    expect(container.querySelector('#canonical-unit-options')).not.toBeNull()
    fireEvent.change(unitInputs[0], { target: { value: 'Tbsp.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith(
        'recipe.replace_ingredients',
        expect.objectContaining({
          ingredients: [expect.objectContaining({ unit: 'tbsp' })],
        }),
      ),
    )
  })

  it('surfaces non-blocking synonym and typo suggestions inside IngredientLinkPicker', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ ingredients: [] }))
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([
      {
        id: 343,
        name: 'Green Onion',
        aliases: [],
        defaultStore: 'Food Lion',
        groceryLocation: ['Produce'],
        substitutes: [],
        neverPurchase: false,
      },
      {
        id: 108,
        name: 'Greek Yogurt',
        aliases: [],
        defaultStore: 'Food Lion',
        groceryLocation: ['Dairy'],
        substitutes: [],
        neverPurchase: false,
      },
    ])
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([])

    render(<EditRecipe slug="garlic-noodles" onUnauthorized={noop} />)
    fireEvent.click(await screen.findByRole('button', { name: '+ Add ingredient' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Link…' })[0])

    const searchBox = screen.getByPlaceholderText('Search ingredients…')
    fireEvent.change(searchBox, { target: { value: 'scallions' } })

    expect(await screen.findByText(/Similar to existing “Green Onion” — use that instead\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add “Scallions” as a new ingredient' })).toBeEnabled()

    fireEvent.change(searchBox, { target: { value: 'greek yoghurt' } })
    expect(await screen.findByText(/Similar to existing “Greek Yogurt” — use that instead\?/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Use Greek Yogurt' }))
    expect(screen.queryByPlaceholderText('Search ingredients…')).not.toBeInTheDocument()
    expect(screen.getAllByText('Greek Yogurt').length).toBeGreaterThanOrEqual(1)
  })
})
