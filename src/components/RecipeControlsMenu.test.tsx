import type React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecipeControlsMenu, countActiveControls } from './RecipeControlsMenu'
import { DEFAULT_FILTERS, type RecipeFilters, type SortOption } from '../lib/recipe-filters'

afterEach(cleanup)

const SORT_LABELS: Record<SortOption, string> = {
  recent: 'Recently added',
  leastCooked: 'Least recently cooked',
  mostCooked: 'Most cooked',
  az: 'A–Z',
}

const Glyph = () => null
const GROUP_MODES = [
  { key: 'cuisine', label: 'Cuisine', icon: Glyph },
  { key: 'type', label: 'Meal Type', icon: Glyph },
  { key: 'time', label: 'Cook Time', icon: Glyph },
] as const

type MenuProps = React.ComponentProps<typeof RecipeControlsMenu<'cuisine' | 'type' | 'time'>>

function setup(overrides: Partial<MenuProps> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    filters: DEFAULT_FILTERS,
    onFiltersChange: vi.fn(),
    sortBy: 'recent' as SortOption,
    onSortChange: vi.fn(),
    sortLabels: SORT_LABELS,
    groupBy: null as 'cuisine' | 'type' | 'time' | null,
    onGroupChange: vi.fn(),
    groupModes: GROUP_MODES,
    onReset: vi.fn(),
    mealTypes: ['Main', 'Snack'],
    cuisines: ['Thai', 'Italian'],
    attributes: ['Fast'],
    equipment: ['Blackstone'],
    origins: ['Web'],
    resultCount: 42,
    ...overrides,
  }
  render(<RecipeControlsMenu {...props} />)
  return props
}

/**
 * The badge is the entire reason collapsing three visible controls into one
 * button is not a regression — if it under-counts, state becomes invisible.
 */
describe('countActiveControls', () => {
  it('is zero for a pristine library', () => {
    expect(countActiveControls(DEFAULT_FILTERS, 'recent', false)).toBe(0)
  })

  it('counts a non-default sort', () => {
    expect(countActiveControls(DEFAULT_FILTERS, 'az', false)).toBe(1)
  })

  it('counts active grouping', () => {
    expect(countActiveControls(DEFAULT_FILTERS, 'recent', true)).toBe(1)
  })

  it('does NOT count the search query — the search box is its own visible control', () => {
    const withQuery: RecipeFilters = { ...DEFAULT_FILTERS, query: 'rice' }
    expect(countActiveControls(withQuery, 'recent', false)).toBe(0)
  })

  it('sums filters, sort and grouping together', () => {
    const filters: RecipeFilters = { ...DEFAULT_FILTERS, mealTypes: ['Main', 'Soup'], cuisine: 'Thai', attributes: ['Fast'] }
    expect(countActiveControls(filters, 'az', true)).toBe(6)
  })
})

describe('RecipeControlsMenu', () => {
  it('renders nothing when closed', () => {
    setup({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is a modal dialog with all three sections', () => {
    setup()
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByText('Sort by')).toBeInTheDocument()
    expect(screen.getByText('Group by')).toBeInTheDocument()
    expect(screen.getByText('Meal type')).toBeInTheDocument()
  })

  it('marks the current sort as pressed and reports a new one', () => {
    const props = setup({ sortBy: 'az' })
    expect(screen.getByRole('button', { name: 'A–Z' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Most cooked' }))
    expect(props.onSortChange).toHaveBeenCalledWith('mostCooked')
  })

  it('groups on a chip tap', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Cuisine' }))
    expect(props.onGroupChange).toHaveBeenCalledWith('cuisine')
  })

  it('UNGROUPS when the already-active chip is tapped — grouping is a choice plus off', () => {
    const props = setup({ groupBy: 'time' })
    fireEvent.click(screen.getByRole('button', { name: 'Cook Time' }))
    expect(props.onGroupChange).toHaveBeenCalledWith(null)
  })

  it('applies a meal-type filter (multi-select)', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Snack' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ mealTypes: ['Snack'] }))
  })

  it('clears a meal-type filter when the active chip is tapped again', () => {
    const props = setup({ filters: { ...DEFAULT_FILTERS, mealTypes: ['Snack'] } })
    fireEvent.click(screen.getByRole('button', { name: 'Snack' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ mealTypes: [] }))
  })

  it('offers cook time as discrete chips rather than a range slider', () => {
    const props = setup()
    expect(screen.queryByRole('slider')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Up to 45 minutes' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ maxCookTime: 45 }))
  })

  it('hides the unknown-cook-time escape hatch until a ceiling is set', () => {
    setup()
    expect(screen.queryByText(/unknown cook time/i)).toBeNull()
  })

  it('offers the unknown-cook-time escape hatch once a ceiling is set', () => {
    setup({ filters: { ...DEFAULT_FILTERS, maxCookTime: 30 } })
    expect(screen.getByText(/unknown cook time/i)).toBeInTheDocument()
  })

  it('resets filters, sort and grouping together', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(props.onReset).toHaveBeenCalled()
  })

  it('closes on the backdrop', () => {
    const props = setup()
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    expect(props.onClose).toHaveBeenCalled()
  })

  it('closes on the footer CTA, which names the result count', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Show 42 recipes' }))
    expect(props.onClose).toHaveBeenCalled()
  })

  it('singularises the footer CTA', () => {
    setup({ resultCount: 1 })
    expect(screen.getByRole('button', { name: 'Show 1 recipe' })).toBeInTheDocument()
  })
})
