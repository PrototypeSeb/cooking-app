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
})
