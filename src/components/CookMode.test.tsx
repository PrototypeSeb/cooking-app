import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CookMode } from './CookMode'
import type { RecipeStepView } from '../lib/api'

const steps: RecipeStepView[] = [
  { stepNumber: 1, text: 'Preheat the oven to 425°F.', durationMinutes: null, isPassive: false, station: null },
  { stepNumber: 2, text: 'Simmer the sauce, stirring occasionally.', durationMinutes: 20, isPassive: true, station: 'Stove' },
  { stepNumber: 3, text: 'Plate and serve immediately.', durationMinutes: null, isPassive: false, station: null },
]

describe('CookMode', () => {
  it('renders the first step, numbered, with its progress', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()
    expect(screen.getByText('Weeknight Chili')).toBeInTheDocument()
  })

  it('moves forward and backward between steps, clamping at both ends', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    // Clamped at the start: Back is disabled and does nothing.
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back).toBeDisabled()
    fireEvent.click(back)
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[1].text)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()
  })

  it('reads as "Done" on the last step and calls onClose instead of advancing past it', () => {
    const onClose = vi.fn()
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument()

    const finish = screen.getByRole('button', { name: 'Done' })
    fireEvent.click(finish)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('navigates with ArrowRight/ArrowLeft', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })

  it('shows duration and passive state combined, and shows nothing when duration is null', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    // Step 1: no duration, not passive — no placeholder text at all.
    expect(screen.queryByText(/min/)).not.toBeInTheDocument()
    expect(screen.queryByText('hands off')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    // Step 2: 20 min, passive — combined into one line per §6.3.
    expect(screen.getByText('20 min · hands off')).toBeInTheDocument()
    expect(screen.getByText('Stove')).toBeInTheDocument()
  })

  it('still renders and stays interactive when navigator.wakeLock is unsupported (jsdom has none)', () => {
    // This is the degradation path the brief calls out explicitly: jsdom
    // has no Screen Wake Lock API, so this exercises the real "unsupported
    // browser" branch rather than a mock standing in for it.
    expect('wakeLock' in navigator).toBe(false)

    const onClose = vi.fn()
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={onClose} />)
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText(steps[1].text)).toBeInTheDocument()
  })
})
