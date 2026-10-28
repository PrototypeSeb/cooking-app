import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { RecipeDetail } from './RecipeDetail'
import * as api from '../lib/api'

vi.mock('../router', () => ({
  navigate: vi.fn(),
  canGoBack: () => false,
  Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

function detail(over: Partial<api.RecipeDetail> = {}): api.RecipeDetail {
  return {
    id: 5,
    slug: 'kimchi-and-spam-fried-rice',
    title: 'Kimchi and Spam Fried Rice',
    mealType: 'Bowl',
    cuisine: 'Korean',
    cookTimeMinutes: 25,
    prepTimeMinutes: null,
    servings: 4,
    attributes: [],
    equipment: [],
    origin: 'The Wok',
    recipeVerified: true,
    isComponent: false,
    createdAt: '2026-01-01T00:00:00Z',
    timesCooked: 3,
    hasRecipe: true,
    heroImageKey: null,
    ingredientSearchBlob: '',
    notes: null,
    sourceCitation: 'The Wok, p. 236',
    sourceUrl: null,
    ingredients: [
      { name: 'Vegetable Oil', amount: 2, unit: 'tbsp', prepNote: null, group: null, isOptional: false, ingredientId: 162 },
      { name: 'medium yellow onion', amount: 0.5, unit: null, prepNote: null, group: null, isOptional: false, ingredientId: null },
    ],
    steps: [{ stepNumber: 1, text: 'Heat 2 tbsp vegetable oil in a wok.', durationMinutes: null, isPassive: false, station: 'stove' }],
    components: [],
    ...over,
  }
}

const noop = () => {}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'fetchRecipePhotos').mockResolvedValue([])
})

describe('RecipeDetail — Grocery items bucket', () => {
  it('lists every ingredient by name, without any amount', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    expect(await screen.findByText('Grocery items')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Vegetable Oil' })).toBeInTheDocument()
    expect(screen.getByText('medium yellow onion')).toBeInTheDocument()
    // The old table rendered "2 tbsp" as its own cell — that's gone.
    expect(screen.queryByText('2 tbsp')).not.toBeInTheDocument()
  })

  it('no longer renders the old two-column Ingredients table or a servings scaler', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    await screen.findByText('Grocery items')
    expect(screen.queryByText('Ingredients')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Fewer servings')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('More servings')).not.toBeInTheDocument()
    // Static now, not interactive.
    expect(screen.getByText('Serves 4')).toBeInTheDocument()
  })

  it('a linked chip opens the ingredient detail modal (§6.9)', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    const fetchIngredientDetail = vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue({
      id: 162,
      name: 'Vegetable Oil',
      ingredientType: null,
      defaultStore: null,
      isSpecialtyStore: false,
      groceryLocation: [],
      usageFrequency: null,
      sourcingType: null,
      preferredBrand: null,
      aliases: [],
      cookingRoles: [],
      containsAllergens: [],
      pantry: { status: null, lastPurchasedAt: null },
      substitutes: [],
      usedIn: { count: 0, recipes: [] },
      neverPurchase: false,
      nutrition: null,
      unitWeights: [],
    })
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Vegetable Oil' }))
    await waitFor(() => expect(fetchIngredientDetail).toHaveBeenCalledWith(162))
  })

  it('a display-text-only line stays plain, not a button', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    await screen.findByText('Grocery items')
    expect(screen.queryByRole('button', { name: 'medium yellow onion' })).not.toBeInTheDocument()
  })

  it('still shows the bucket, plus the "no recipe written" note, for a recipe with no steps', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(
      detail({ hasRecipe: false, steps: [], recipeVerified: false, ingredients: [{ name: 'Ground Beef', amount: null, unit: null, prepNote: null, group: null, isOptional: false, ingredientId: 9 }] }),
    )
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    expect(await screen.findByText('Grocery items')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ground Beef' })).toBeInTheDocument()
    expect(screen.getByText('No recipe written yet')).toBeInTheDocument()
  })

  it('renders step text with amounts inline, exactly as stored (Cook Mode gets the same text for free)', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    expect(await screen.findByText('Heat 2 tbsp vegetable oil in a wok.')).toBeInTheDocument()
  })

  it('opens the MeasurementsDrawer from the Amounts button without replacing GroceryItemsBucket (D-37)', async () => {
    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail())
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    const amountsBtn = await screen.findByRole('button', { name: 'Amounts' })
    fireEvent.click(amountsBtn)

    expect(screen.getByRole('dialog', { name: 'Amounts' })).toBeInTheDocument()
    expect(screen.getByText('2 tbsp')).toBeInTheDocument()
    expect(screen.getByText('½')).toBeInTheDocument()

    // Scale to 2x -> 2 tbsp × 2 = ¼ cup, ½ × 2 = 1
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    expect(screen.getByText('¼ cup')).toBeInTheDocument()
    expect(screen.getByText('8 servings')).toBeInTheDocument()
    // Static "Serves 4" on RecipeDetail header remains unchanged
    expect(screen.getByText('Serves 4')).toBeInTheDocument()
  })

  it('renders quiet per-serving macros and opens NutritionGapsSheet on tap (Phase E5, D-36)', async () => {
    const nutrition: api.RecipeNutrition = {
      servings: 4,
      perServing: { kcal: 540, proteinG: 38, carbsG: 45, fatG: 22, fiberG: 6 },
      total: { kcal: 2160, proteinG: 152, carbsG: 180, fatG: 88, fiberG: 24 },
      coverage: {
        counted: 7,
        eligible: 9,
        status: 'partial',
        gaps: [{ name: 'Parmesan', ingredientId: 112, reason: 'no_nutrition' }],
        excludedComponents: [],
      },
    }

    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ nutrition }))
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    // Tabular figures with ≈ and "from 7 of 9 ingredients ›"
    expect(
      await screen.findByText('≈ 540 kcal · 38 g protein · 45 g carbs · 22 g fat per serving'),
    ).toBeInTheDocument()
    expect(screen.getByText(/from 7 of 9 ingredients/)).toBeInTheDocument()

    // Tapping opens NutritionGapsSheet
    fireEvent.click(screen.getByRole('button', { name: /Nutrition: tap to view coverage and gaps/ }))
    expect(screen.getByRole('dialog', { name: 'Nutrition data and gaps' })).toBeInTheDocument()
    expect(screen.getByText('Parmesan')).toBeInTheDocument()
    expect(screen.getByText('Missing nutrition data')).toBeInTheDocument()
  })

  it('renders 100% data pill without ≈ for complete coverage', async () => {
    const nutrition: api.RecipeNutrition = {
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

    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ nutrition }))
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    expect(
      await screen.findByText('500 kcal · 30 g protein · 40 g carbs · 20 g fat per serving'),
    ).toBeInTheDocument()
    expect(screen.getByText('100% data')).toBeInTheDocument()
    expect(screen.queryByText(/≈/)).not.toBeInTheDocument()
  })

  it('renders "Not enough data yet" and no numbers when coverage is insufficient', async () => {
    const nutrition: api.RecipeNutrition = {
      servings: 4,
      perServing: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      total: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      coverage: {
        counted: 1,
        eligible: 4,
        status: 'insufficient',
        gaps: [{ name: 'Spices', ingredientId: 99, reason: 'no_nutrition' }],
        excludedComponents: [],
      },
    }

    vi.spyOn(api, 'fetchRecipeDetail').mockResolvedValue(detail({ nutrition }))
    render(<RecipeDetail slug="kimchi-and-spam-fried-rice" onUnauthorized={noop} />)

    expect(await screen.findByText('Not enough data yet')).toBeInTheDocument()
    expect(screen.getByText(/from 1 of 4 ingredients/)).toBeInTheDocument()
    // No macro numbers rendered!
    expect(screen.queryByText(/kcal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/protein/)).not.toBeInTheDocument()

    // Tapping still opens GapsSheet
    fireEvent.click(screen.getByRole('button', { name: /Nutrition coverage: Not enough data yet/ }))
    expect(screen.getByRole('dialog', { name: 'Nutrition data and gaps' })).toBeInTheDocument()
    expect(screen.getByText('Spices')).toBeInTheDocument()
  })
})
