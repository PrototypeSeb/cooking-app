import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { chooseFontSize, computeChunks, CookMode, splitSentences, stripStepMarkdown } from './CookMode'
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

  it('shows duration and passive state combined into the header line, and shows nothing when duration is null', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    // Step 1: no duration, not passive — no placeholder text at all.
    expect(screen.queryByText(/min/)).not.toBeInTheDocument()
    expect(screen.queryByText(/hands off/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    // Step 2: 20 min, passive — folded into the "Step N of M" header line
    // (reclaiming the vertical space the old below-text meta block used) and
    // the station shown as its own small line underneath.
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Step 2 of 3 · 20 min · hands off')).toBeInTheDocument()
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

  it('strips a stray safe-area top inset onto the header, matching the footer’s existing bottom-inset pattern', () => {
    // jsdom can't evaluate env() itself, but the style string carrying it is
    // exactly what makes the Dynamic Island overlap bug (found while
    // building this) go away on a real device.
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    const header = screen.getByText('Weeknight Chili').closest('header')
    expect(header?.getAttribute('style')).toContain('env(safe-area-inset-top)')
  })
})

// jsdom has no real layout engine — `clientHeight`/`scrollHeight` are always
// 0, so the fitting *algorithms* are tested directly here with fake
// measurement callbacks instead of through a rendered CookMode. This is the
// only way to verify the fit math in this environment (same reasoning as
// src/lib/photo.ts's stubbed-canvas tests).
describe('stripStepMarkdown', () => {
  it('removes bold and strikethrough markers but keeps the text they wrapped', () => {
    expect(stripStepMarkdown('**For the Beef:** sear until browned.')).toBe('For the Beef: sear until browned.')
    expect(stripStepMarkdown('Add the ~~cold~~ room-temperature butter.')).toBe('Add the cold room-temperature butter.')
  })

  it('leaves ordinary text alone', () => {
    expect(stripStepMarkdown('Preheat the oven to 425°F.')).toBe('Preheat the oven to 425°F.')
  })
})

describe('splitSentences', () => {
  it('splits on sentence-ending punctuation followed by whitespace', () => {
    expect(splitSentences('Preheat the oven. Season the chicken. Roast for 40 minutes.')).toEqual([
      'Preheat the oven.',
      'Season the chicken.',
      'Roast for 40 minutes.',
    ])
  })

  it('keeps a single sentence with no terminal punctuation as one piece', () => {
    expect(splitSentences('Stir occasionally')).toEqual(['Stir occasionally'])
  })
})

describe('computeChunks', () => {
  const text = 'Preheat the oven. Season the chicken well on all sides. Roast for 40 minutes, then rest for 10 more.'

  it('returns the whole step as one chunk when it already fits', () => {
    expect(computeChunks(text, () => 100, 500)).toEqual([text])
  })

  it('keeps a single-sentence step as one chunk even if it does not fit — nothing safe to split on', () => {
    const oneSentence = 'Stir the very long simmering sauce continuously without stopping for a good long while'
    expect(computeChunks(oneSentence, () => 9999, 100)).toEqual([oneSentence])
  })

  it('splits into the fewest chunks that each fit, at sentence boundaries', () => {
    // Height grows with the number of sentences accumulated so far — a
    // stand-in for "more text needs more vertical space" without touching
    // real layout.
    const heightPerSentence = 100
    const measure = (candidate: string) => splitSentences(candidate).length * heightPerSentence
    const chunks = computeChunks(text, measure, 250)
    expect(chunks).toEqual(['Preheat the oven. Season the chicken well on all sides.', 'Roast for 40 minutes, then rest for 10 more.'])
    // Every chunk actually fits under the fake measurement — the property
    // that matters, not the exact split point.
    for (const chunk of chunks) expect(measure(chunk)).toBeLessThanOrEqual(250)
  })

  it('keeps an oversized single sentence as its own chunk rather than looping forever trying to shrink it', () => {
    const measure = (candidate: string) => (candidate.includes('Season') ? 9999 : 50)
    const chunks = computeChunks(text, measure, 100)
    expect(chunks).toContain('Season the chicken well on all sides.')
  })
})

describe('chooseFontSize', () => {
  it('picks the largest size whose measured height still fits the box', () => {
    // Smaller font → smaller height. Of [48, 40, 32, 24], only 24 (48px
    // tall) fits under a 60px box — 32 would need 64px.
    const heightAt = (size: number) => size * 2
    expect(chooseFontSize(heightAt, 60, [48, 40, 32, 24])).toBe(24)
  })

  it('falls back to the smallest size in the ladder when nothing fits', () => {
    const heightAt = () => 9999
    expect(chooseFontSize(heightAt, 10, [48, 40, 32, 24, 22])).toBe(22)
  })

  it('returns the ceiling when even the largest size fits comfortably', () => {
    const heightAt = (size: number) => size
    expect(chooseFontSize(heightAt, 1000, [48, 40, 32, 24, 22])).toBe(48)
  })
})
