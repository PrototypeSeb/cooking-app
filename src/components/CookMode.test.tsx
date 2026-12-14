import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseFontSize, computeChunks, CookMode, splitSentences, stripStepMarkdown } from './CookMode'
import type { RecipeComponentView, RecipeStepView } from '../lib/api'
import { createCookSession, saveCookSession, SINGLE_PART_ID } from '../lib/cook/session'

const steps: RecipeStepView[] = [
  { stepNumber: 1, text: 'Preheat the oven to 425°F.', durationMinutes: null, isPassive: false, station: null },
  { stepNumber: 2, text: 'Simmer the sauce for 20 minutes, stirring occasionally.', durationMinutes: 20, isPassive: true, station: 'Stove' },
  { stepNumber: 3, text: 'Plate and serve immediately.', durationMinutes: null, isPassive: false, station: null },
]

const multiPartSteps: RecipeStepView[] = [
  { stepNumber: 1, text: 'Sauté garlic in olive oil for 3 minutes.', durationMinutes: 3, isPassive: false, station: 'Stove', partLabel: 'Sauce' },
  { stepNumber: 2, text: 'Simmer the sauce for 25 minutes until thickened.', durationMinutes: 25, isPassive: true, station: 'Stove', partLabel: 'Sauce' },
  { stepNumber: 3, text: 'Bring a large pot of salted water to a boil.', durationMinutes: 10, isPassive: true, station: 'Stove', partLabel: 'Pasta & bake' },
  { stepNumber: 4, text: 'Toss pasta with sauce and bake for 20 minutes.', durationMinutes: 20, isPassive: true, station: 'Oven', partLabel: 'Pasta & bake' },
]

describe('CookMode', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
    Reflect.deleteProperty(navigator, 'wakeLock')
  })

  it('renders step 0 Mise en place screen on initial open', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()
    expect(screen.getByText('Gather Ingredients')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start Cooking →' })).toBeInTheDocument()
  })

  it('advances from Mise en place to the first step, numbered, with its progress', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()
    expect(screen.getByText('Weeknight Chili')).toBeInTheDocument()
  })

  it('keeps single-part DOM identical to Phase E1 (no part switcher, no Overview button) and portals to body', () => {
    localStorage.setItem('cook-knuckle-hint-shown', '1')
    const { container, baseElement } = render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: 'Cook Mode — Weeknight Chili' })
    expect(dialog.parentElement).toBe(document.body)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Recipe parts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Overview' })).not.toBeInTheDocument()
    expect(baseElement.querySelectorAll('header > *')).toHaveLength(2)
    expect(baseElement.querySelector('header > button[aria-label="Close Cook Mode"]')).not.toBeNull()
  })

  it('moves forward and backward between steps, clamping at both ends', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)

    const back = screen.getByRole('button', { name: 'Back' })
    expect(back).toBeDisabled()
    fireEvent.click(back)
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[1].text)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()
  })

  it('reads as "Done" on the last step and calls onClose instead of advancing past it', () => {
    const onClose = vi.fn()
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))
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
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()
  })

  it('shows duration and passive state combined into the header line, and shows nothing when duration is null', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))

    expect(screen.queryByText(/min/)).not.toBeInTheDocument()
    expect(screen.queryByText(/hands off/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Step 2 of 3 · 20 min · hands off')).toBeInTheDocument()
    expect(screen.getByText('Stove')).toBeInTheDocument()
  })

  it('still renders and stays interactive when navigator.wakeLock is unsupported (jsdom has none)', () => {
    expect('wakeLock' in navigator).toBe(false)

    const onClose = vi.fn()
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()
    expect(screen.queryByText('Screen stays on')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText(steps[1].text)).toBeInTheDocument()
  })

  it('shows "Screen stays on" while the wake lock is held', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: vi.fn().mockResolvedValue({
          released: false,
          release: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }),
      },
      configurable: true,
    })

    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('Screen stays on')).toBeInTheDocument()
  })

  it('strips a stray safe-area top inset onto the header, matching the footer’s existing bottom-inset pattern', () => {
    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    const header = screen.getByText('Weeknight Chili').closest('header')
    expect(header?.getAttribute('style')).toContain('env(safe-area-inset-top)')
  })

  it('supports knuckle tap zones (left 30% back, right 70% next) with 350ms debounce and drag rejection', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)

    render(<CookMode title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    const main = screen.getByText('Gather Ingredients').closest('main')!
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 600,
      right: 400,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })

    // On Step 0: Left 30% (x = 50 / 400) is guarded
    fireEvent.pointerDown(main, { clientX: 50, clientY: 200 })
    fireEvent.click(main, { clientX: 50, clientY: 200 })
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()

    // Right 70% (x = 300 / 400 = 0.75) -> advances to Step 1
    vi.setSystemTime(1_001_000)
    fireEvent.pointerDown(main, { clientX: 300, clientY: 200 })
    fireEvent.click(main, { clientX: 300, clientY: 200 })
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    // Right 70% after debounce -> advances to Step 2
    vi.setSystemTime(1_002_000)
    fireEvent.pointerDown(main, { clientX: 300, clientY: 200 })
    fireEvent.click(main, { clientX: 300, clientY: 200 })
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    // Immediate tap within 350ms debounce is ignored
    vi.setSystemTime(1_002_200)
    fireEvent.pointerDown(main, { clientX: 300, clientY: 200 })
    fireEvent.click(main, { clientX: 300, clientY: 200 })
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    // Pointer drag > 10px is ignored even after debounce
    vi.setSystemTime(1_003_000)
    fireEvent.pointerDown(main, { clientX: 300, clientY: 200 })
    fireEvent.click(main, { clientX: 325, clientY: 200 })
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    // Left 30% (x = 50 / 400 = 0.125) after debounce -> goes back to Step 1
    vi.setSystemTime(1_004_000)
    fireEvent.pointerDown(main, { clientX: 50, clientY: 200 })
    fireEvent.click(main, { clientX: 50, clientY: 200 })
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })

  it('detects in-step timers, runs them in the dock, rings with a banner, and guards leaving while running', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)

    const timerSteps: RecipeStepView[] = [
      { stepNumber: 1, text: 'Bake for 5 to 7 minutes.', durationMinutes: 7, isPassive: true, station: 'oven' },
      { stepNumber: 2, text: 'Cook for 3 minutes per side.', durationMinutes: 3, isPassive: false, station: 'stove' },
    ]
    const onClose = vi.fn()
    render(<CookMode slug="test-dish" title="Test Dish" steps={timerSteps} onClose={onClose} />)

    // Advance from Step 0 to Step 1
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))

    // Step 1 shows range chip "▶ Bake 5–7 min"
    const chip = screen.getByRole('button', { name: '▶ Bake 5–7 min' })
    fireEvent.click(chip)

    // Chip tap does NOT trigger knuckle navigation (stays on Step 1)
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument()
    // Timer dock appears with 5:00 (lower bound of 5–7 min)
    expect(screen.getByRole('region', { name: 'Active timers' })).toHaveTextContent('Bake · 5:00')

    // Trying to close while timer is running shows confirmation prompt
    fireEvent.click(screen.getByRole('button', { name: 'Close Cook Mode' }))
    expect(screen.getByText('1 timer still running. Leave anyway?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }))

    // Advance to Step 2 and click dock item to jump back to Step 1
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '▶ Cook 3 min (per side)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Bake · 5:00/ }))
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument()

    // Advance wall clock by 5 minutes -> timer rings at lower bound with range note
    act(() => {
      vi.advanceTimersByTime(300_000)
    })
    expect(screen.getByText("Bake: time's up")).toBeInTheDocument()
    expect(screen.getByText('Check now · up to 2 more min.')).toBeInTheDocument()

    // +1 min resumes countdown at 1:00
    fireEvent.click(screen.getByRole('button', { name: '+1 min' }))
    expect(screen.queryByText("Bake: time's up")).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Active timers' })).toHaveTextContent('Bake · 1:00')

    // Advance 1 min and dismiss
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText("Bake: time's up")).not.toBeInTheDocument()
  })

  it('offers a session resume prompt when a fresh (<12h) session exists', () => {
    const now = Date.now()
    const saved = createCookSession('weeknight-chili', SINGLE_PART_ID, now - 60_000)
    saved.cursors[SINGLE_PART_ID].stepIndex = 2
    saved.timers = [
      {
        id: 't-1',
        partId: SINGLE_PART_ID,
        stepNumber: 2,
        spanIndex: 0,
        label: 'Simmer',
        minSec: 1200,
        maxSec: 1200,
        state: 'running',
        endsAt: now + 600_000,
        pausedRemainingMs: null,
      },
    ]
    saveCookSession(saved)

    render(<CookMode slug="weeknight-chili" title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    expect(screen.getByText('Pick up where you left off? Step 2 · 1 timer running')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.queryByText(/Pick up where you left off/)).not.toBeInTheDocument()
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Active timers' })).toHaveTextContent('Simmer · 10:00')
  })

  it('renders multi-part switcher, preserves per-part cursors on tap/swipe, and hands off between parts before Done', () => {
    const onClose = vi.fn()
    render(<CookMode slug="baked-ziti" title="Baked Ziti" steps={multiPartSteps} onClose={onClose} />)

    // Advance past Step 0 (Mise en place) to Step 1 of Sauce
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))

    const nav = screen.getByRole('navigation', { name: 'Recipe parts' })
    expect(nav).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sauce · 1/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByRole('button', { name: 'Pasta & bake · 1/2' })).not.toHaveAttribute('aria-current')

    // Advance Sauce to step 2 of 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('button', { name: 'Sauce · 2/2' })).toBeInTheDocument()
    expect(screen.getByText(multiPartSteps[1].text)).toBeInTheDocument()

    // Swipe left on the switcher strip to switch to Pasta & bake
    fireEvent.touchStart(nav, { touches: [{ clientX: 250, clientY: 20 }] })
    fireEvent.touchEnd(nav, { changedTouches: [{ clientX: 120, clientY: 20 }] })
    expect(screen.getByRole('button', { name: 'Pasta & bake · 1/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(multiPartSteps[2].text)).toBeInTheDocument()

    // Tap Sauce pill -> restores Sauce at step 2 of 2
    fireEvent.click(screen.getByRole('button', { name: 'Sauce · 2/2' }))
    expect(screen.getByText(multiPartSteps[1].text)).toBeInTheDocument()

    // Finishing Sauce (when Pasta & bake is not done) marks Sauce ✓ and offers one-tap handoff
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('button', { name: 'Sauce ✓' })).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    const handoff = screen.getByRole('button', { name: 'Sauce done. Next: Pasta & bake →' })
    fireEvent.click(handoff)
    expect(screen.getByRole('button', { name: 'Pasta & bake · 1/2' })).toHaveAttribute('aria-current', 'step')

    // Finish Pasta & bake -> since Sauce is already ✓, the last step shows "Done" and closes Cook Mode
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    const doneBtn = screen.getByRole('button', { name: 'Done' })
    fireEvent.click(doneBtn)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows F13-lite "While this simmers" prompt on passive steps with a running timer and jumps across parts from timer dock', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)

    render(<CookMode slug="baked-ziti" title="Baked Ziti" steps={multiPartSteps} onClose={vi.fn()} />)

    // Start cooking (Step 1 Sauce)
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))

    // Go to Sauce step 2 (passive, 25 min)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.queryByRole('button', { name: /While this simmers/ })).not.toBeInTheDocument()

    // Start the 25 min timer
    fireEvent.click(screen.getByRole('button', { name: '▶ Simmer 25 min' }))

    // F13-lite prompt appears underneath the timer chip
    const whileBtn = screen.getByRole('button', {
      name: 'While this simmers → Pasta & bake, step 1: Bring a large pot of salted water to a boil.',
    })
    fireEvent.click(whileBtn)

    // Switched to Pasta & bake step 1
    expect(screen.getByRole('button', { name: 'Pasta & bake · 1/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(multiPartSteps[2].text)).toBeInTheDocument()

    // Timer dock shows cross-part label "Sauce · Simmer · 25:00" and jumps back to Sauce step 2 on click
    const dockBtn = screen.getByRole('button', { name: /Sauce · Simmer · 25:00/ })
    fireEvent.click(dockBtn)
    expect(screen.getByRole('button', { name: 'Sauce · 2/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(multiPartSteps[1].text)).toBeInTheDocument()
  })

  it('renders F13-lite Overview sheet with stocked component note, part duration summaries, and step jumping', () => {
    const components: RecipeComponentView[] = [
      {
        slug: 'ragu',
        title: 'Ragù',
        isRequired: true,
        inStock: true,
        heroImageKey: null,
        steps: [{ stepNumber: 1, text: 'Brown beef and simmer.', durationMinutes: 60, isPassive: true, station: 'Stove' }],
      },
    ]

    render(
      <CookMode
        slug="baked-ziti"
        title="Baked Ziti"
        steps={multiPartSteps}
        components={components}
        onClose={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    const dialog = screen.getByRole('dialog', { name: 'Cook overview' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByText('Using your Ragù from the fridge')).toBeInTheDocument()
    expect(screen.getByText('~3m active · 25m hands-off')).toBeInTheDocument()
    expect(screen.getByText('~30m hands-off')).toBeInTheDocument()

    // Tap Pasta & bake step 2 in Overview -> jumps to Pasta & bake step 2 and closes sheet
    fireEvent.click(screen.getByRole('button', { name: /2\.\s*Toss pasta with sauce and bake for 20 minutes\./ }))
    expect(screen.queryByRole('dialog', { name: 'Cook overview' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pasta & bake · 2/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(multiPartSteps[3].text)).toBeInTheDocument()
  })

  it('names the active part and step in the multi-part session resume prompt', () => {
    const now = Date.now()
    const saved = createCookSession('baked-ziti', 'p:pasta-bake', now - 60_000)
    saved.cursors['p:sauce'] = { stepIndex: 2, chunkIndex: 0, done: false }
    saved.cursors['p:pasta-bake'] = { stepIndex: 2, chunkIndex: 0, done: false }
    saveCookSession(saved)

    render(<CookMode slug="baked-ziti" title="Baked Ziti" steps={multiPartSteps} onClose={vi.fn()} />)
    expect(screen.getByText('Pick up where you left off? Pasta & bake, step 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.getByRole('button', { name: 'Pasta & bake · 2/2' })).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(multiPartSteps[3].text)).toBeInTheDocument()
  })

  it('opens the Measurements drawer from the Amounts handle, shows active scale in the handle ("Amounts · 2×"), and leaves step prose untouched', () => {
    const ingredients = [
      { name: 'Ground Beef', amount: 0.75, unit: 'lb', prepNote: null, group: null, isOptional: false, ingredientId: 1 },
      { name: 'Garlic', amount: 3, unit: 'clove', prepNote: null, group: null, isOptional: false, ingredientId: 2 },
    ]
    render(
      <CookMode
        slug="weeknight-chili"
        title="Weeknight Chili"
        servings={2}
        ingredients={ingredients}
        steps={steps}
        onClose={vi.fn()}
      />,
    )

    // On Step 0, ingredients are displayed directly; advancing to Step 1 reveals the Amounts drawer handle
    fireEvent.click(screen.getByRole('button', { name: 'Start Cooking →' }))

    // Handle reads "Amounts" at 1x
    fireEvent.click(screen.getByRole('button', { name: 'Amounts' }))
    expect(screen.getByRole('dialog', { name: 'Amounts' })).toBeInTheDocument()
    expect(screen.getByText('¾ lb')).toBeInTheDocument()
    expect(screen.getByText('3 cloves')).toBeInTheDocument()

    // Scale to 2x and toggle to grams ("Single test": 0.75 lb × 2 = 680 g)
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    fireEvent.click(screen.getByRole('button', { name: 'g' }))
    expect(screen.getByText('680 g')).toBeInTheDocument()
    expect(screen.getByText('6 cloves')).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent(
      'ⓘ Steps still show amounts for 2 servings. Use these for 4.',
    )

    // Close drawer via Escape -> handle now visibly reads "Amounts · 2×" and step prose is untouched
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Amounts' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Amounts · 2×' })).toBeInTheDocument()
    expect(screen.getByText(steps[0].text)).toBeInTheDocument()
  })
})

  it('displays full ingredients list grouped by part, scaled to servings on Step 0', () => {
    const ingredients = [
      { name: 'Ground Beef', amount: 0.75, unit: 'lb', prepNote: null, group: 'Chili Base', isOptional: false, ingredientId: 1 },
      { name: 'Garlic', amount: 3, unit: 'clove', prepNote: 'minced', group: 'Chili Base', isOptional: false, ingredientId: 2 },
    ]
    const components: RecipeComponentView[] = [
      {
        slug: 'chili-sauce',
        title: 'Chili Sauce',
        isRequired: true,
        inStock: false,
        heroImageKey: null,
        ingredients: [
          { name: 'Tomato Paste', amount: 2, unit: 'tbsp', prepNote: null, group: null, isOptional: false, ingredientId: 3 },
        ],
        steps: [{ stepNumber: 1, text: 'Whisk tomato paste with broth.', durationMinutes: 5, isPassive: false, station: 'Stove' }],
      },
    ]

    render(
      <CookMode
        slug="weeknight-chili"
        title="Weeknight Chili"
        servings={2}
        ingredients={ingredients}
        components={components}
        steps={steps}
        onClose={vi.fn()}
      />,
    )

    // Renders Step 0 title and groups
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()
    expect(screen.getByText('Chili Sauce')).toBeInTheDocument()
    expect(screen.getByText('Chili Base')).toBeInTheDocument()
    expect(screen.getByText('Ground Beef')).toBeInTheDocument()
    expect(screen.getByText('¾ lb')).toBeInTheDocument()
    expect(screen.getByText('3 cloves')).toBeInTheDocument()
    expect(screen.getByText('2 tbsp')).toBeInTheDocument()

    // Scale to 2x (4 servings) via stepper
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    expect(screen.getByText('1½ lb')).toBeInTheDocument()
    expect(screen.getByText('6 cloves')).toBeInTheDocument()
    // 2 tbsp scaled to 2x = 4 tbsp = ¼ cup
    expect(screen.getByText('¼ cup')).toBeInTheDocument()

    // Toggle mass display to grams
    fireEvent.click(screen.getByRole('button', { name: 'g' }))
    expect(screen.getByText('680 g')).toBeInTheDocument()
  })

  it('restores a session saved at Step 0 cleanly', () => {
    const now = Date.now()
    const saved = createCookSession('weeknight-chili', SINGLE_PART_ID, now - 60_000)
    saved.cursors[SINGLE_PART_ID].stepIndex = 0
    saved.scale = 2
    saveCookSession(saved)

    render(<CookMode slug="weeknight-chili" title="Weeknight Chili" steps={steps} onClose={vi.fn()} />)
    expect(screen.getByText('Pick up where you left off? Mise en place')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.getByText('Prep · Mise en place')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start Cooking →' })).toBeInTheDocument()
  })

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
    const heightPerSentence = 100
    const measure = (candidate: string) => splitSentences(candidate).length * heightPerSentence
    const chunks = computeChunks(text, measure, 250)
    expect(chunks).toEqual(['Preheat the oven. Season the chicken well on all sides.', 'Roast for 40 minutes, then rest for 10 more.'])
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
