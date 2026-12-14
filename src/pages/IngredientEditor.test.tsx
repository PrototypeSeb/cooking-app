import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { IngredientEditor } from './IngredientEditor'
import * as api from '../lib/api'
import { OfflineError, UnauthorizedError, type IngredientDetail } from '../lib/api'

vi.mock('../router', () => ({ navigate: vi.fn() }))

const noop = () => {}

function detail(over: Partial<IngredientDetail> = {}): IngredientDetail {
  return {
    id: 5,
    name: 'Ginger',
    ingredientType: 'Vegetable',
    defaultStore: 'Food Lion',
    isSpecialtyStore: false,
    groceryLocation: ['Produce'],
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
    ...over,
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'fetchPantry').mockResolvedValue({
    categories: [{ name: 'Produce', inStock: 0, low: 0, outOfStock: 0, probablyOut: 0, items: [] }],
    overdue: [],
    components: [],
    settings: {},
  })
})

describe('IngredientEditor — create mode', () => {
  it('renders "Add an ingredient" with no Never-buy control (ingredient.set_never_purchase needs a real id)', async () => {
    render(<IngredientEditor onUnauthorized={noop} />)
    expect(await screen.findByRole('heading', { name: 'Add an ingredient' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Never buy this/ })).not.toBeInTheDocument()
  })

  it('disables Save until a name is entered', async () => {
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })
    expect(screen.getByRole('button', { name: 'Add ingredient' })).toBeDisabled()

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'Turmeric' } })
    expect(screen.getByRole('button', { name: 'Add ingredient' })).not.toBeDisabled()
  })

  // Regression: this screen shipped with `pb-10`, so on a phone its Save /
  // Cancel row rendered underneath the fixed TabBar and could not be
  // tapped at all. jsdom loads no CSS, so there is no computed padding to
  // assert on — the class token is the only observable, and a sub-24
  // one is the bug. Every other mobile screen reserves pb-24/pb-28.
  it('reserves bottom room for the fixed TabBar so the save row is reachable on a phone', async () => {
    const { container } = render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })
    const page = container.firstElementChild as HTMLElement
    const mobilePb = page.className.match(/(?:^|\s)pb-(\d+)/)
    expect(mobilePb).not.toBeNull()
    expect(Number(mobilePb![1])).toBeGreaterThanOrEqual(24)
  })

  it('submits ingredient.create with the entered fields and navigates to /pantry', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const router = await import('../router')
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'Turmeric' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. Vegetable'), { target: { value: 'Spice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.create', {
        name: 'Turmeric',
        ingredientType: 'Spice',
        defaultStore: null,
        groceryLocation: [],
        aliases: [],
        preferredBrand: null,
        sourcingType: null,
        usageFrequency: null,
      }),
    )
    expect(router.navigate).toHaveBeenCalledWith('/pantry')
  })

  it('adds and removes alias and aisle chips', async () => {
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    fireEvent.change(screen.getByPlaceholderText('e.g. scallion'), { target: { value: 'Curcuma' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0])
    expect(screen.getByText('Curcuma')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove Curcuma' }))
    expect(screen.queryByText('Curcuma')).not.toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('e.g. Produce'), { target: { value: 'Spices' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1])
    expect(screen.getByText('Spices')).toBeInTheDocument()
  })

  it('reveals "how often we restock" only once the staple option is chosen, and never renders the raw enum words', async () => {
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    expect(screen.queryByText('How often we restock')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Always — it's a staple we restock"))
    expect(screen.getByText('How often we restock')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Only when a recipe needs it'))
    expect(screen.queryByText('How often we restock')).not.toBeInTheDocument()

    expect(document.body.textContent).not.toMatch(/By Exception|Auto-Trigger/)
  })

  it('sends the staple sourcing type plus a chosen restocking cadence', async () => {
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'Rice' } })
    fireEvent.click(screen.getByLabelText("Always — it's a staple we restock"))
    fireEvent.change(screen.getByDisplayValue('—'), { target: { value: 'Monthly' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith(
        'ingredient.create',
        expect.objectContaining({ sourcingType: 'Auto-Trigger', usageFrequency: 'Monthly' }),
      ),
    )
  })
})

describe('IngredientEditor — edit mode', () => {
  it('loads and prefills the existing record', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      detail({ aliases: ['Curcuma'], preferredBrand: "Lay's — Barbecue", sourcingType: 'Auto-Trigger', usageFrequency: 'Weekly', neverPurchase: true }),
    )
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)

    expect(await screen.findByRole('heading', { name: 'Edit ingredient' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('Ginger')).toBeInTheDocument()
    expect(screen.getByText('Curcuma')).toBeInTheDocument()
    expect(screen.getByDisplayValue("Lay's — Barbecue")).toBeInTheDocument()
    expect(screen.getByLabelText("Always — it's a staple we restock")).toBeChecked()
    expect(screen.getByText('How often we restock')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Never buy this/ })).toBeChecked()
  })

  it('submits ingredient.update with the ingredientId, and ingredient.set_never_purchase only when that changed', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(detail({ neverPurchase: false }))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    fireEvent.change(screen.getByDisplayValue('Ginger'), { target: { value: 'Ginger Root' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Never buy this/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.update', {
        ingredientId: 5,
        name: 'Ginger Root',
        ingredientType: 'Vegetable',
        defaultStore: 'Food Lion',
        groceryLocation: ['Produce'],
        aliases: [],
        preferredBrand: null,
        sourcingType: null,
        usageFrequency: null,
      }),
    )
    expect(submitOp).toHaveBeenCalledWith('ingredient.set_never_purchase', { ingredientId: 5, neverPurchase: true })
  })

  it('does not submit ingredient.set_never_purchase when the never-buy flag is untouched', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(detail({ neverPurchase: false }))
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.update', expect.anything()))
    expect(submitOp).not.toHaveBeenCalledWith('ingredient.set_never_purchase', expect.anything())
  })

  it('escalates a 401 rather than swallowing it', async () => {
    const onUnauthorized = vi.fn()
    vi.spyOn(api, 'fetchIngredientDetail').mockRejectedValue(new UnauthorizedError())
    render(<IngredientEditor ingredientId={5} onUnauthorized={onUnauthorized} />)
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled())
  })

  it('says editing needs a connection when offline, rather than showing broken empty fields', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockRejectedValue(new OfflineError())
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    expect(await screen.findByText('Editing an ingredient needs a connection.')).toBeInTheDocument()
  })

  it('loads and displays nutrition and unit weights in edit mode', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      detail({
        nutrition: {
          kcalPer100g: 80,
          proteinGPer100g: 1.8,
          carbsGPer100g: 17.8,
          fatGPer100g: 0.8,
          fiberGPer100g: 2.0,
          source: 'usda_fdc',
          fdcId: 169231,
          updatedAt: '2026-10-28T00:00:00Z',
        },
        unitWeights: [
          {
            id: 1,
            unit: 'slice',
            gramsPerUnit: 2,
            source: 'usda_fdc',
            note: null,
            updatedAt: '2026-10-28T00:00:00Z',
          },
        ],
      }),
    )
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    expect(screen.getByText('Nutrition (per 100 g)')).toBeInTheDocument()
    expect(screen.getByText('USDA #169231')).toBeInTheDocument()
    expect(screen.getByDisplayValue('80')).toBeInTheDocument()
    expect(screen.getByDisplayValue('1.8')).toBeInTheDocument()
    expect(screen.getByText('1 slice =')).toBeInTheDocument()
    expect(screen.getByText('2 g')).toBeInTheDocument()
  })

  it('updates nutrition and submits ingredient.set_nutrition on save', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(detail())
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    const calorieInputs = screen.getAllByPlaceholderText('0')
    fireEvent.change(calorieInputs[0], { target: { value: '120' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith(
        'ingredient.set_nutrition',
        expect.objectContaining({
          ingredientId: 5,
          kcalPer100g: 120,
          source: 'manual',
        }),
      ),
    )
  })

  it('clears nutrition and submits ingredient.clear_nutrition on save', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      detail({
        nutrition: {
          kcalPer100g: 80,
          proteinGPer100g: 2,
          carbsGPer100g: 10,
          fatGPer100g: 1,
          fiberGPer100g: 1,
          source: 'manual',
          fdcId: null,
          updatedAt: '2026-10-28T00:00:00Z',
        },
      }),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.clear_nutrition', {
        ingredientId: 5,
      }),
    )
  })

  it('adds and removes unit weights and submits ingredient ops on save', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      detail({
        unitWeights: [
          {
            id: 1,
            unit: 'slice',
            gramsPerUnit: 2,
            source: 'usda_fdc',
            note: null,
            updatedAt: '2026-10-28T00:00:00Z',
          },
        ],
      }),
    )
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    // Remove existing 'slice' weight
    fireEvent.click(screen.getByRole('button', { name: 'Remove weight for slice' }))

    // Add new 'piece' weight = 15g
    fireEvent.change(screen.getByPlaceholderText('e.g. clove or cup'), { target: { value: 'piece' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 3'), { target: { value: '15' } })
    // The "Add" button for unit weight is the last button labeled "Add"
    const addButtons = screen.getAllByRole('button', { name: 'Add' })
    fireEvent.click(addButtons[addButtons.length - 1])

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(submitOp).toHaveBeenCalledWith('ingredient.clear_unit_weight', {
        ingredientId: 5,
        unit: 'slice',
      })
      expect(submitOp).toHaveBeenCalledWith('ingredient.set_unit_weight', {
        ingredientId: 5,
        unit: 'piece',
        gramsPerUnit: 15,
      })
    })
  })
});

describe('IngredientEditor — canonical duplicate guard in create mode', () => {
  it('blocks creating a duplicate when canonical key matches an existing master ingredient or alias', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([
      {
        id: 369,
        name: 'Bell Pepper',
        aliases: ['Sweet Pepper'],
        defaultStore: 'Food Lion',
        groceryLocation: ['Produce'],
        substitutes: [],
        neverPurchase: false,
      },
    ])
    const router = await import('../router')
    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'bell peppers' } })

    expect(await screen.findByText(/“Bell Pepper” already exists/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add ingredient' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Open “Bell Pepper”' }))
    expect(router.navigate).toHaveBeenCalledWith('/ingredients/369/edit')
  })

  it('shows a non-blocking suggestion for synonyms and typos in create mode while still allowing save', async () => {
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
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

    render(<IngredientEditor onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Add an ingredient' })

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'Scallions' } })
    expect(await screen.findByText(/Similar to existing “Green Onion” — use that instead\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add ingredient' })).toBeEnabled()

    fireEvent.change(screen.getByPlaceholderText('e.g. Ginger'), { target: { value: 'Greek Yoghurt' } })
    expect(await screen.findByText(/Similar to existing “Greek Yogurt” — use that instead\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add ingredient' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }))
    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith(
        'ingredient.create',
        expect.objectContaining({ name: 'Greek Yoghurt' }),
      ),
    )
  })
})

describe('IngredientEditor — edit mode merge into another ingredient', () => {
  it('searches target, confirms two-step merge, calls ingredient.merge, and navigates to /pantry', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(detail({ id: 5, name: 'Scallion' }))
    vi.spyOn(api, 'searchIngredients').mockResolvedValue([
      { id: 5, name: 'Scallion', defaultStore: null, groceryLocation: [], neverPurchase: false },
      { id: 343, name: 'Green Onion', defaultStore: 'Food Lion', groceryLocation: ['Produce'], neverPurchase: false },
    ])
    const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
    const router = await import('../router')

    render(<IngredientEditor ingredientId={5} onUnauthorized={noop} />)
    await screen.findByRole('heading', { name: 'Edit ingredient' })

    fireEvent.click(screen.getByText('Merge into another ingredient'))
    fireEvent.change(screen.getByPlaceholderText('Search for an ingredient…'), { target: { value: 'green' } })

    const targetBtn = await screen.findByRole('button', { name: 'Green Onion' })
    expect(screen.queryByRole('button', { name: 'Scallion' })).not.toBeInTheDocument()
    fireEvent.click(targetBtn)

    expect(submitOp).not.toHaveBeenCalled()
    expect(screen.getByText(/Merge "Scallion" into "Green Onion"\?/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Merge — can't be undone" }))

    await waitFor(() =>
      expect(submitOp).toHaveBeenCalledWith('ingredient.merge', { sourceId: 5, targetId: 343 }),
    )
    expect(router.navigate).toHaveBeenCalledWith('/pantry')
  })
})
