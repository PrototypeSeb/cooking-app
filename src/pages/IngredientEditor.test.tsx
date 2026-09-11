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
})
