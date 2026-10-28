import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import type { MassDisplaySystem } from '../../shared/convert'
import type { RecipeIngredientView, RecipeNutrition } from '../lib/api'
import { MeasurementsDrawer } from './MeasurementsDrawer'

const sampleIngredients: RecipeIngredientView[] = [
  { name: 'Ground beef', amount: 0.75, unit: 'lb', prepNote: null, group: null, isOptional: false, ingredientId: 1 },
  { name: 'Crushed tomatoes', amount: 1, unit: 'can', prepNote: '28oz', group: null, isOptional: false, ingredientId: 2 },
  { name: 'Garlic', amount: 3, unit: 'clove', prepNote: null, group: null, isOptional: false, ingredientId: 3 },
  { name: 'Olive oil', amount: 1, unit: 'tbsp', prepNote: null, group: null, isOptional: false, ingredientId: 4 },
  { name: 'Parmesan', amount: null, unit: null, prepNote: null, group: null, isOptional: false, ingredientId: 5 },
]

function Harness({
  ingredients = sampleIngredients,
  baseServings = 2,
  initialScale = 1,
  initialMass = 'as_written' as MassDisplaySystem,
  nutrition,
  onClose = vi.fn(),
}: {
  ingredients?: RecipeIngredientView[]
  baseServings?: number
  initialScale?: number
  initialMass?: MassDisplaySystem
  nutrition?: RecipeNutrition | null
  onClose?: () => void
}) {
  const [scale, setScale] = useState(initialScale)
  const [massDisplay, setMassDisplay] = useState<MassDisplaySystem>(initialMass)
  return (
    <MeasurementsDrawer
      ingredients={ingredients}
      baseServings={baseServings}
      scale={scale}
      onScaleChange={setScale}
      massDisplay={massDisplay}
      onMassDisplayChange={setMassDisplay}
      nutrition={nutrition}
      onClose={onClose}
    />
  )
}

describe('MeasurementsDrawer', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('renders 1x amounts, hides prose-mismatch note at 1x, and scales dynamically on preset tap', () => {
    render(<Harness />)

    expect(screen.getByText('2 servings')).toBeInTheDocument()
    expect(screen.getByText('¾ lb')).toBeInTheDocument()
    expect(screen.getByText('1 can')).toBeInTheDocument()
    expect(screen.getByText('3 cloves')).toBeInTheDocument()
    expect(screen.getByText('1 tbsp')).toBeInTheDocument()
    expect(screen.getByText('amount not specified')).toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    // Tap 2x preset -> matches §3.3.3 wireframe (4 servings, 1½ lb, 2 cans, 6 cloves, 2 tbsp, prose note)
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    expect(screen.getByText('4 servings')).toBeInTheDocument()
    expect(screen.getByText('1½ lb')).toBeInTheDocument()
    expect(screen.getByText('2 cans')).toBeInTheDocument()
    expect(screen.getByText('6 cloves')).toBeInTheDocument()
    expect(screen.getByText('2 tbsp')).toBeInTheDocument()
    expect(screen.getByText('amount not specified')).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent(
      'ⓘ Steps still show amounts for 2 servings. Use these for 4.',
    )
  })

  it('keeps the servings stepper and scale presets synchronized', () => {
    render(<Harness baseServings={2} />)

    // Stepper + from 2 -> 3 servings (scale = 1.5x)
    fireEvent.click(screen.getByRole('button', { name: 'Increase servings' }))
    expect(screen.getByText('3 servings')).toBeInTheDocument()
    // 1 tbsp × 1.5 = 1½ tbsp
    expect(screen.getByText('1½ tbsp')).toBeInTheDocument()

    // Stepper + from 3 -> 4 servings (scale = 2x, highlights 2× preset)
    fireEvent.click(screen.getByRole('button', { name: 'Increase servings' }))
    expect(screen.getByText('4 servings')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2×' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('toggles all mass rows between oz and g, persists choice, and supports per-row tap-to-convert', () => {
    render(<Harness baseServings={2} initialScale={2} />)

    // At 2×, 0.75 lb × 2 = 1.5 lb = 680 g
    expect(screen.getByText('1½ lb')).toBeInTheDocument()

    // Tap individual mass row -> flips just Ground beef to 680 g
    fireEvent.click(screen.getByRole('button', { name: /Convert Ground beef weight/ }))
    expect(screen.getByText('680 g')).toBeInTheDocument()

    // Tap again -> flips back to 1 lb 8 oz
    fireEvent.click(screen.getByRole('button', { name: /Convert Ground beef weight/ }))
    expect(screen.getByText('1 lb 8 oz')).toBeInTheDocument()

    // Global 'g' toggle -> converts to 680 g and persists to localStorage['mass-display']
    fireEvent.click(screen.getByRole('button', { name: 'g' }))
    expect(screen.getByText('680 g')).toBeInTheDocument()
    expect(localStorage.getItem('mass-display')).toBe('g')
  })

  it('hides the oz | g toggle when the recipe has no mass ingredients', () => {
    const volumeOnly: RecipeIngredientView[] = [
      { name: 'Olive oil', amount: 2, unit: 'tbsp', prepNote: null, group: null, isOptional: false, ingredientId: 4 },
    ]
    render(<Harness ingredients={volumeOnly} />)
    expect(screen.queryByRole('group', { name: 'Weight unit system' })).not.toBeInTheDocument()
  })

  it('renders scaled whole-dish total in drawer footer when nutrition is present', () => {
    const nutrition: RecipeNutrition = {
      servings: 2,
      perServing: { kcal: 1080, proteinG: 76, carbsG: 90, fatG: 44, fiberG: 12 },
      total: { kcal: 2160, proteinG: 152, carbsG: 180, fatG: 88, fiberG: 24 },
      coverage: {
        counted: 7,
        eligible: 9,
        status: 'partial',
        gaps: [],
        excludedComponents: [],
      },
    }

    render(<Harness nutrition={nutrition} initialScale={1} />)
    // 1x scale
    expect(screen.getByText('Whole dish: ≈ 2,160 kcal')).toBeInTheDocument()

    // 2x scale: "Whole dish at 2×: ≈ 4,320 kcal"
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    expect(screen.getByText('Whole dish at 2×: ≈ 4,320 kcal')).toBeInTheDocument()
  })

  it('hides whole-dish total when nutrition status is insufficient or null', () => {
    const insufficient: RecipeNutrition = {
      servings: 2,
      perServing: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      total: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
      coverage: {
        counted: 1,
        eligible: 4,
        status: 'insufficient',
        gaps: [],
        excludedComponents: [],
      },
    }

    const { rerender } = render(<Harness nutrition={insufficient} />)
    expect(screen.queryByText(/Whole dish/)).not.toBeInTheDocument()

    rerender(<Harness nutrition={null} />)
    expect(screen.queryByText(/Whole dish/)).not.toBeInTheDocument()
  })
})

