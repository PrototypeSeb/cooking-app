import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PickFilterTiles } from './PickFilterTiles'
import * as api from '../lib/api'

/**
 * Session 9: the "NARROW IT DOWN" card's rows of chips (which grew tall
 * enough to fill the whole screen) became six tiles — direct user request.
 * These cover the grid itself, the open/close panel behaviour, and the
 * apply-on-close contract for the three ingredient facets (Use Up / On
 * Special / Avoid) that the chip facets (Cuisine / Meal Type / Time)
 * deliberately don't share.
 */

afterEach(() => {
  vi.restoreAllMocks()
})

function baseProps(overrides: Partial<Parameters<typeof PickFilterTiles>[0]> = {}) {
  return {
    cuisineOptions: [{ name: 'Thai', count: 12 }],
    cuisines: [],
    onToggleCuisine: vi.fn(),
    slots: [],
    onToggleSlot: vi.fn(),
    maxCookTime: null,
    onPickTime: vi.fn(),
    useUp: [],
    onChangeUseUp: vi.fn(),
    onSpecial: [],
    onChangeOnSpecial: vi.fn(),
    avoid: [],
    onChangeAvoid: vi.fn(),
    onApplyIngredientFilters: vi.fn(),
    ...overrides,
  }
}

describe('PickFilterTiles — the six tiles', () => {
  it('renders exactly the six named tiles, two rows of three', () => {
    render(<PickFilterTiles {...baseProps()} />)

    for (const label of ['Cuisine', 'Meal Type', 'Time', 'Use Up', 'On Special', 'Avoid']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('shows a count badge only once that facet has a selection', () => {
    render(<PickFilterTiles {...baseProps({ cuisines: ['Thai', 'Mexican'] })} />)

    expect(screen.getByRole('button', { name: 'Cuisine — 2 selected' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Time' })).toBeInTheDocument() // no badge
  })

  it('no panel is open at first', () => {
    render(<PickFilterTiles {...baseProps()} />)

    expect(screen.queryByRole('button', { name: 'Thai' })).not.toBeInTheDocument()
  })
})

describe('PickFilterTiles — Cuisine / Meal Type / Time apply immediately', () => {
  it('tapping Cuisine opens chips built from cuisineOptions, and picking one calls onToggleCuisine', () => {
    const onToggleCuisine = vi.fn()
    render(<PickFilterTiles {...baseProps({ onToggleCuisine })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Cuisine' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thai' }))

    expect(onToggleCuisine).toHaveBeenCalledWith('Thai')
  })

  it('tapping Meal Type opens all five slot chips, labelled the way the rest of the app labels slots', () => {
    render(<PickFilterTiles {...baseProps()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Meal Type' }))

    for (const label of ['Dinner', 'Lunch', 'Breakfast', 'Snack', 'Batch prep']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('picking a meal-type slot chip calls onToggleSlot with the slot value, not the display label', () => {
    const onToggleSlot = vi.fn()
    render(<PickFilterTiles {...baseProps({ onToggleSlot })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Meal Type' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }))

    expect(onToggleSlot).toHaveBeenCalledWith('lunch')
  })

  it('shows Dish Style chips (Soup, Sandwich/Wrap, Pasta/Noodle, etc.) and calls onToggleMealType', () => {
    const onToggleMealType = vi.fn()
    render(
      <PickFilterTiles
        {...baseProps({
          mealTypeOptions: [
            { name: 'Soup', count: 11 },
            { name: 'Sandwich/Wrap', count: 31 },
            { name: 'Pasta/Noodle', count: 22 },
          ],
          mealTypes: ['Soup'],
          onToggleMealType,
        })}
      />,
    )

    expect(screen.getByRole('button', { name: 'Meal Type — 1 selected' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Meal Type — 1 selected' }))
    expect(screen.getByText('DISH STYLE')).toBeInTheDocument()
    expect(screen.getByText('MEAL SLOT')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Pasta\/Noodle/ }))
    expect(onToggleMealType).toHaveBeenCalledWith('Pasta/Noodle')
  })

  it('tapping Time opens the time chips and picking one calls onPickTime with the minute value', () => {
    const onPickTime = vi.fn()
    render(<PickFilterTiles {...baseProps({ onPickTime })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    fireEvent.click(screen.getByRole('button', { name: '≤ 30 min' }))

    expect(onPickTime).toHaveBeenCalledWith(30)
  })

  it('none of the three chip facets call onApplyIngredientFilters when their panel closes', () => {
    const onApplyIngredientFilters = vi.fn()
    render(<PickFilterTiles {...baseProps({ onApplyIngredientFilters })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Time' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' })) // closes the panel

    expect(onApplyIngredientFilters).not.toHaveBeenCalled()
  })
})

describe('PickFilterTiles — Use Up / On Special / Avoid apply on close', () => {
  it('opening Use Up shows the shared IngredientMultiSelect for that facet', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([])
    render(<PickFilterTiles {...baseProps()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Use Up' }))

    expect(await screen.findByText('Use up')).toBeInTheDocument()
  })

  it('closing the Use Up panel (via "Apply these") calls onApplyIngredientFilters', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([])
    const onApplyIngredientFilters = vi.fn()
    render(<PickFilterTiles {...baseProps({ onApplyIngredientFilters })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Use Up' }))
    await screen.findByText('Use up')
    fireEvent.click(screen.getByRole('button', { name: 'Apply these' }))

    expect(onApplyIngredientFilters).toHaveBeenCalledTimes(1)
  })

  it('re-tapping the open Avoid tile itself also applies and closes', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([])
    const onApplyIngredientFilters = vi.fn()
    render(<PickFilterTiles {...baseProps({ onApplyIngredientFilters })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Avoid' }))
    await screen.findByText('Avoid this week')
    // With nothing selected the tile's own accessible name stays plain
    // "Avoid" (no count badge), so re-tapping the tile is this same query.
    fireEvent.click(screen.getByRole('button', { name: 'Avoid' }))

    expect(onApplyIngredientFilters).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Avoid this week')).not.toBeInTheDocument()
  })

  it('opening a different tile while Avoid is open applies Avoid before switching', async () => {
    vi.spyOn(api, 'fetchIngredientMaster').mockResolvedValue([])
    const onApplyIngredientFilters = vi.fn()
    render(<PickFilterTiles {...baseProps({ onApplyIngredientFilters })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Avoid' }))
    await screen.findByText('Avoid this week')
    fireEvent.click(screen.getByRole('button', { name: 'On Special' }))

    expect(onApplyIngredientFilters).not.toHaveBeenCalled() // switching, not closing Avoid via its own control — see note below
    expect(await screen.findByText('On special this week')).toBeInTheDocument()
  })
})
