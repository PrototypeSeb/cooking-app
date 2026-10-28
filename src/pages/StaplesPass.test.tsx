import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StaplesPass } from './StaplesPass'
import * as api from '../lib/api'
import type { Pantry, PantryItem } from '../lib/api'

afterEach(() => {
  vi.restoreAllMocks()
})

function stapleItem(name: string, ingredientId: number): PantryItem {
  return {
    ingredientId,
    name,
    status: 'out_of_stock',
    lastPurchasedAt: null,
    lastAuditedAt: null,
    manualOverride: false,
    sourcingType: 'Auto-Trigger',
    usageFrequency: 'Weekly',
    defaultStore: 'Food Lion',
    preferredBrand: null,
    probablyOut: false,
  }
}

const samplePantry: Pantry = {
  categories: [
    {
      name: 'Spices',
      inStock: 0,
      low: 0,
      outOfStock: 1,
      probablyOut: 0,
      items: [stapleItem('Black Pepper', 1)],
    },
  ],
  overdue: [],
  components: [],
  settings: {},
}

describe('StaplesPass', () => {
  it('renders unaudited staples and header refresh button reloads data', async () => {
    const fetchPantry = vi.spyOn(api, 'fetchPantry').mockResolvedValue(samplePantry)

    render(<StaplesPass onUnauthorized={vi.fn()} />)

    expect(await screen.findByText('Staples pass')).toBeInTheDocument()
    // Open Spices category accordion
    fireEvent.click(screen.getByRole('button', { name: /Spices/ }))
    expect(await screen.findByText('Black Pepper')).toBeInTheDocument()
    expect(fetchPantry).toHaveBeenCalledTimes(1)

    const refreshBtn = screen.getByRole('button', { name: 'Refresh staples' })
    expect(refreshBtn).toBeInTheDocument()

    const updatedPantry: Pantry = {
      categories: [
        {
          name: 'Spices',
          inStock: 0,
          low: 0,
          outOfStock: 1,
          probablyOut: 0,
          items: [stapleItem('Kosher Salt', 2)],
        },
      ],
      overdue: [],
      components: [],
      settings: {},
    }
    fetchPantry.mockResolvedValueOnce(updatedPantry)
    fireEvent.click(refreshBtn)

    await waitFor(() => expect(fetchPantry).toHaveBeenCalledTimes(2))
    // The opened category survives refresh and reflects the new item
    expect(await screen.findByText('Kosher Salt')).toBeInTheDocument()
  })
})
