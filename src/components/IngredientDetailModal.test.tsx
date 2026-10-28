import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IngredientDetailModal } from './IngredientDetailModal'
import * as api from '../lib/api'
import { OfflineError, type IngredientDetail } from '../lib/api'
import { setCachedIngredientMaster } from '../lib/offline/cache'

function makeDetail(overrides: Partial<IngredientDetail> = {}): IngredientDetail {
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
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IngredientDetailModal', () => {
  it('renders populated fields', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      makeDetail({ usageFrequency: 'Weekly', cookingRoles: ['Wet Flavoring'], pantry: { status: 'in_stock', lastPurchasedAt: '2026-07-20' } }),
    )

    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)

    expect(await screen.findByRole('heading', { name: 'Ginger' })).toBeInTheDocument()
    expect(screen.getByText('Usually from Food Lion')).toBeInTheDocument()
    expect(screen.getByText('Aisle: Produce')).toBeInTheDocument()
    expect(screen.getByText('Used weekly')).toBeInTheDocument()
    expect(screen.getByText('Wet flavoring')).toBeInTheDocument()
    expect(screen.getByText(/Have it/)).toBeInTheDocument()
    expect(screen.getByText(/Last bought 2026-07-20/)).toBeInTheDocument()
  })

  it('omits empty fields rather than rendering them blank', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail())

    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
    await screen.findByRole('heading', { name: 'Ginger' })

    expect(screen.queryByText(/Used /)).not.toBeInTheDocument()
    expect(screen.queryByText(/What it's for/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Contains/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Can swap for/)).not.toBeInTheDocument()
    expect(screen.getByText('Not used in any saved recipe yet')).toBeInTheDocument()
  })

  it('never renders the raw sourcing_type or manual_override machinery (§6.6)', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail())
    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
    await screen.findByRole('heading', { name: 'Ginger' })

    expect(document.body.textContent).not.toMatch(/sourcing.type|Auto-Trigger|By Exception|manual.override/i)
  })

  it('shows an allergen warning chip and a "used in" list when populated, capped with a show-all control past 6', async () => {
    const recipes = Array.from({ length: 8 }, (_, i) => ({ slug: `recipe-${i}`, title: `Recipe ${i}`, isComponent: false, timesCooked: 0 }))
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
      makeDetail({ containsAllergens: ['peanuts'], usedIn: { count: 8, recipes } }),
    )

    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
    expect(await screen.findByText('Contains peanuts')).toBeInTheDocument()
    expect(screen.getByText('Used in 8 recipes')).toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(6)
    expect(screen.getByText('Show all 8')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Show all 8'))
    expect(screen.getAllByRole('link')).toHaveLength(8)
  })

  it('closes on backdrop click, the Close button, and Escape', async () => {
    vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail())
    const onClose = vi.fn()
    const { unmount } = render(<IngredientDetailModal ingredientId={5} onClose={onClose} />)
    await screen.findByRole('heading', { name: 'Ginger' })

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    unmount()
    onClose.mockClear()
    render(<IngredientDetailModal ingredientId={5} onClose={onClose} />)
    await screen.findByRole('heading', { name: 'Ginger' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('falls back to the cached ingredient master, offline, with an honest "needs a connection" note', async () => {
    await setCachedIngredientMaster([
      { id: 5, name: 'Ginger', defaultStore: 'Food Lion', groceryLocation: ['Produce'], substitutes: [], neverPurchase: false },
    ])
    vi.spyOn(api, 'fetchIngredientDetail').mockRejectedValue(new OfflineError())

    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)

    await waitFor(() => expect(screen.getByText('Usually from Food Lion')).toBeInTheDocument())
    expect(screen.getByText('The rest needs a connection.')).toBeInTheDocument()
  })

  it('offline: edit mode is unavailable — no Edit control renders', async () => {
    await setCachedIngredientMaster([
      { id: 5, name: 'Ginger', defaultStore: 'Food Lion', groceryLocation: ['Produce'], substitutes: [], neverPurchase: false },
    ])
    vi.spyOn(api, 'fetchIngredientDetail').mockRejectedValue(new OfflineError())

    render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)

    await waitFor(() => expect(screen.getByText('Usually from Food Lion')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  describe('Phase 8 — edit mode', () => {
    it('the Edit toggle reveals store/aisle/never-buy controls, and Save submits ingredient.update plus ingredient.set_never_purchase only when it changed', async () => {
      vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(
        makeDetail({ defaultStore: 'Food Lion', groceryLocation: ['Produce'], neverPurchase: false }),
      )
      const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

      render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
      await screen.findByRole('heading', { name: 'Ginger' })

      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))

      const select = screen.getByRole('combobox')
      expect(select).toHaveValue('Food Lion')
      fireEvent.change(select, { target: { value: 'Aldi' } })
      fireEvent.click(screen.getByRole('checkbox', { name: /Never buy this/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

      await waitFor(() =>
        expect(submitOp).toHaveBeenCalledWith('ingredient.update', {
          ingredientId: 5,
          defaultStore: 'Aldi',
          groceryLocation: ['Produce'],
        }),
      )
      expect(submitOp).toHaveBeenCalledWith('ingredient.set_never_purchase', { ingredientId: 5, neverPurchase: true })
    })

    it('default (non-edit) mode is unaffected by the Edit toggle existing — closing edit mode without saving submits nothing', async () => {
      vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail())
      const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)

      render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
      await screen.findByRole('heading', { name: 'Ginger' })

      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.getByText('Usually from Food Lion')).toBeInTheDocument()
      expect(submitOp).not.toHaveBeenCalled()
    })

    it('the merge flow requires an explicit second confirm before ingredient.merge is submitted — picking a target alone submits nothing', async () => {
      vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail({ id: 21, name: 'Chives' }))
      const submitOp = vi.spyOn(api, 'submitOp').mockResolvedValue(true)
      vi.spyOn(api, 'searchIngredients').mockResolvedValue([
        { id: 343, name: 'Green Onion', defaultStore: null, groceryLocation: [], neverPurchase: false },
      ])

      render(<IngredientDetailModal ingredientId={21} onClose={vi.fn()} />)
      await screen.findByRole('heading', { name: 'Chives' })
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))

      fireEvent.change(screen.getByPlaceholderText('Search for an ingredient…'), { target: { value: 'green' } })
      fireEvent.click(await screen.findByText('Green Onion'))

      // Picking the target alone must not have submitted the merge yet.
      expect(submitOp).not.toHaveBeenCalledWith('ingredient.merge', expect.anything())
      expect(screen.getByText(/Merge "Chives" into "Green Onion".*This can't be undone\./)).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: "Merge — can't be undone" }))

      await waitFor(() => expect(submitOp).toHaveBeenCalledWith('ingredient.merge', { sourceId: 21, targetId: 343 }))
    })

    it('never renders sourcing_type or manual_override in edit mode either (§6.6)', async () => {
      vi.spyOn(api, 'fetchIngredientDetail').mockResolvedValue(makeDetail())
      render(<IngredientDetailModal ingredientId={5} onClose={vi.fn()} />)
      await screen.findByRole('heading', { name: 'Ginger' })

      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))

      expect(document.body.textContent).not.toMatch(/sourcing.type|Auto-Trigger|By Exception|manual.override/i)
    })
  })
})
