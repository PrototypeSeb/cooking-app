import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TabBar } from './TabBar'
import { PlusMenu } from './PlusMenu'

/**
 * The bar dropped from five tabs to four plus a create button, which means
 * two things now have to hold that didn't before: routes that are no
 * longer tabs must still light a sensible tab (or the bar reads as broken
 * on a third of the app's screens), and the + must not navigate.
 */

describe('TabBar — four tabs and a create button', () => {
  it('renders exactly four tabs, with Pool/Plan no longer among them', () => {
    render(<TabBar current="home" onPlus={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grocery' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recipes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pantry' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pool' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument()
  })

  it('opens the create menu rather than navigating', () => {
    const onPlus = vi.fn()
    render(<TabBar current="home" onPlus={onPlus} />)

    fireEvent.click(screen.getByRole('button', { name: /^New —/ }))

    expect(onPlus).toHaveBeenCalledTimes(1)
    expect(window.location.pathname).not.toBe('/pick')
  })

  it.each([
    ['plan', 'Home'],
    ['pick', 'Home'],
    ['settings', 'Home'],
    ['cleanup', 'Home'],
    ['detail', 'Recipes'],
    ['add', 'Recipes'],
  ] as const)('lights %s under the %s tab', (route, expected) => {
    render(<TabBar current={route} onPlus={vi.fn()} />)

    expect(screen.getByRole('button', { name: expected })).toHaveAttribute('aria-current', 'page')
  })

  it('shows the grocery count, and caps it rather than breaking the layout', () => {
    const { rerender } = render(<TabBar current="home" groceryCount={7} onPlus={vi.fn()} />)
    expect(screen.getByText('7')).toBeInTheDocument()

    rerender(<TabBar current="home" groceryCount={120} onPlus={vi.fn()} />)
    expect(screen.getByText('99+')).toBeInTheDocument()
  })

  it('hides the badge at zero — an empty list is not news', () => {
    render(<TabBar current="home" groceryCount={0} onPlus={vi.fn()} />)
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('pins to bottom-0 without compositor transform promotion that detaches on iOS scroll', () => {
    render(<TabBar current="home" onPlus={vi.fn()} />)
    const nav = screen.getByRole('navigation', { name: 'Primary' })

    expect(nav.className).toContain('fixed')
    expect(nav.className).toContain('bottom-0')
    expect(nav.className).toContain('after:top-full')
    expect(nav.className).not.toContain('will-change-transform')
    expect(nav.className).not.toContain('transform-gpu')
    expect(nav.style.transform).toBe('')
  })
})

describe('PlusMenu', () => {
  it('offers the five create actions', () => {
    render(<PlusMenu onClose={vi.fn()} onQuickAdd={vi.fn()} onMarkOut={vi.fn()} onNewPlan={vi.fn()} />)

    expect(screen.getByText('Add to the grocery list')).toBeInTheDocument()
    expect(screen.getByText('Mark something out of stock')).toBeInTheDocument()
    expect(screen.getByText('New meal plan')).toBeInTheDocument()
    expect(screen.getByText('Add a recipe')).toBeInTheDocument()
    expect(screen.getByText('Add an ingredient')).toBeInTheDocument()
  })

  it('the new ingredient action navigates (rather than firing a sheet handler) and closes the menu', () => {
    const onClose = vi.fn()
    window.history.pushState(null, '', '/home')
    render(<PlusMenu onClose={onClose} onQuickAdd={vi.fn()} onMarkOut={vi.fn()} onNewPlan={vi.fn()} />)

    fireEvent.click(screen.getByText('Add an ingredient'))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(window.location.pathname).toBe('/ingredients/new')
  })

  it('routes the two sheet actions to their own handlers, not to navigation', () => {
    const onQuickAdd = vi.fn()
    const onMarkOut = vi.fn()
    render(<PlusMenu onClose={vi.fn()} onQuickAdd={onQuickAdd} onMarkOut={onMarkOut} onNewPlan={vi.fn()} />)

    fireEvent.click(screen.getByText('Add to the grocery list'))
    expect(onQuickAdd).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('Mark something out of stock'))
    expect(onMarkOut).toHaveBeenCalledTimes(1)
  })

  it('is dismissible by the backdrop, which is a real control', () => {
    const onClose = vi.fn()
    render(<PlusMenu onClose={onClose} onQuickAdd={vi.fn()} onMarkOut={vi.fn()} onNewPlan={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalled()
  })
})

describe('PlusMenu — New meal plan asks before it starts', () => {
  // It used to navigate straight to /pick, which never started anything
  // new: it added to whatever pool was already there. Since Session 10
  // deleted the weekly reset, a pool persists until someone ends it, so
  // this is the only place in the app where "start a new week" is on the
  // path people actually take. See NewPlanPrompt.
  it('hands off to the prompt instead of navigating', () => {
    const onNewPlan = vi.fn()
    const onClose = vi.fn()
    window.history.pushState(null, '', '/home')
    render(<PlusMenu onClose={onClose} onQuickAdd={vi.fn()} onMarkOut={vi.fn()} onNewPlan={onNewPlan} />)

    fireEvent.click(screen.getByText('New meal plan'))

    expect(onNewPlan).toHaveBeenCalledTimes(1)
    expect(window.location.pathname).toBe('/home')
  })
})
