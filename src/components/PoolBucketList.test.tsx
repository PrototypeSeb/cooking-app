import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PoolBucketList } from './PoolBucketList'
import type { PlanEntry } from '../lib/api'

/**
 * Extracted from Home.test.tsx's "the pool bucket switch" describe block
 * (session 9) — same assertions, now against the standalone component so
 * both Home and Pick get one tested implementation instead of two copies
 * that could drift.
 */

function entry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 1,
    recipeId: 100,
    recipeSlug: 'test-recipe',
    recipeTitle: 'Test Recipe',
    heroImageKey: null,
    mealType: 'Main',
    cuisine: 'Thai',
    cookTimeMinutes: 30,
    isComponent: false,
    assignedDate: null,
    slot: 'dinner',
    status: 'planned',
    autoAdded: false,
    warnings: [],
    ...overrides,
  }
}

describe('PoolBucketList — bucketing', () => {
  it('opens on Dinners, showing dinners and nothing else', () => {
    render(
      <PoolBucketList
        entries={[
          entry({ id: 1, recipeTitle: 'A Dinner', slot: 'dinner' }),
          entry({ id: 2, recipeTitle: 'A Lunch', slot: 'lunch' }),
          entry({ id: 3, recipeTitle: 'A Batch', slot: 'batch_prep' }),
        ]}
      />,
    )

    expect(screen.getByText('A Dinner')).toBeInTheDocument()
    expect(screen.queryByText('A Lunch')).not.toBeInTheDocument()
    expect(screen.queryByText('A Batch')).not.toBeInTheDocument()
  })

  it('sweeps breakfast, lunch AND snack into "Other Meals" — the catch-all, not a lunch bucket', () => {
    render(
      <PoolBucketList
        entries={[
          entry({ id: 1, recipeTitle: 'A Lunch', slot: 'lunch' }),
          entry({ id: 2, recipeTitle: 'A Breakfast', slot: 'breakfast' }),
          entry({ id: 3, recipeTitle: 'A Snack', slot: 'snack' }),
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Other Meals' }))

    expect(screen.getByText('A Lunch')).toBeInTheDocument()
    expect(screen.getByText('A Breakfast')).toBeInTheDocument()
    expect(screen.getByText('A Snack')).toBeInTheDocument()
  })

  it('puts batch prep in its own bucket', () => {
    render(<PoolBucketList entries={[entry({ id: 1, recipeTitle: 'A Batch', slot: 'batch_prep' })]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Batch Prep' }))

    expect(screen.getByText('A Batch')).toBeInTheDocument()
  })

  it('says which bucket is empty rather than looking broken', () => {
    render(<PoolBucketList entries={[entry({ id: 1, recipeTitle: 'A Dinner', slot: 'dinner' })]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Batch Prep' }))

    expect(screen.getByText(/Nothing in this bucket yet/)).toBeInTheDocument()
  })

  it('caps the list at the given limit and offers the rest via "Manage"', () => {
    render(
      <PoolBucketList
        entries={Array.from({ length: 8 }, (_, i) => entry({ id: i + 1, recipeTitle: `Dinner ${i + 1}`, slot: 'dinner' }))}
        limit={6}
      />,
    )

    expect(screen.getByText('Dinner 1')).toBeInTheDocument()
    expect(screen.getByText('Dinner 6')).toBeInTheDocument()
    expect(screen.queryByText('Dinner 7')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /2 more in the pool/ })).toBeInTheDocument()
  })

  it('does not offer "more" when everything already fits', () => {
    render(<PoolBucketList entries={[entry({ id: 1, recipeTitle: 'Only Dinner', slot: 'dinner' })]} />)

    expect(screen.getByText('Only Dinner')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /more in the pool/ })).not.toBeInTheDocument()
  })

  it('renders the given heading, so Pick can call this "Current plan" while Home keeps "This week\'s pool"', () => {
    render(<PoolBucketList entries={[]} heading="Current plan" />)

    expect(screen.getByRole('heading', { name: 'Current plan' })).toBeInTheDocument()
  })

  it('defaults to "This week\'s pool" when no heading is given', () => {
    render(<PoolBucketList entries={[]} />)

    expect(screen.getByRole('heading', { name: "This week's pool" })).toBeInTheDocument()
  })
})

describe('PoolBucketList — no day assignment', () => {
  it('has no "Tonight" callout, even for an entry still carrying a date', () => {
    render(<PoolBucketList entries={[entry({ id: 1, recipeTitle: 'Dated Meal', assignedDate: '2026-08-18' })]} />)

    expect(screen.getByText('Dated Meal')).toBeInTheDocument()
    expect(screen.queryByText(/^Tonight$/)).not.toBeInTheDocument()
  })
})
