import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHideOnScroll } from './useHideOnScroll'

// The app scrolls `document`/`window` on phones (see the hook's own
// comment for why `document` is the dispatch target that exercises the
// same code path as a real page scroll — a capturing listener on `window`
// still sees it because capture doesn't depend on `bubbles`).
function scrollTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
  act(() => {
    document.dispatchEvent(new Event('scroll'))
  })
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useHideOnScroll', () => {
  it('is visible initially', () => {
    const { result } = renderHook(() => useHideOnScroll())
    expect(result.current.hidden).toBe(false)
  })

  it('hides on scrolling down past the threshold', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(200)
    expect(result.current.hidden).toBe(true)
  })

  it('does NOT reveal on one long continuous upward drag', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(400) // down past the threshold: hidden
    expect(result.current.hidden).toBe(true)

    // One continuous drag back up, as a stream of same-direction deltas
    // with no reversal and no idle gap between any two of them — this is
    // the whole point of the "gesture", not "scroll" distinction: however
    // far a single drag travels, it's still only ONE upward gesture.
    for (const y of [380, 350, 310, 260, 200, 150, 100]) {
      scrollTo(y)
      advance(20) // well under GESTURE_IDLE_MS — same gesture continues
    }

    expect(result.current.hidden).toBe(true)
  })

  it('reveals after two upward gestures separated by an idle pause', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(300) // down: hidden, gesture count reset to 0
    expect(result.current.hidden).toBe(true)

    scrollTo(250) // up: first gesture (direction reversal), count -> 1
    expect(result.current.hidden).toBe(true)

    advance(200) // longer than GESTURE_IDLE_MS: the gesture ends

    scrollTo(200) // up again: idle elapsed since the last event, so this
    // starts a NEW gesture even though the direction didn't change —
    // count -> 2 -> reveal.
    expect(result.current.hidden).toBe(false)
  })

  it('a downward scroll resets the upward-gesture count', () => {
    // "Down -> up -> down -> up", the reset half of the requirement: a
    // downward flick between the two upward ones zeroes the count each
    // time, so each up-flick only ever gets the count to 1 — it never
    // reaches UP_GESTURES_TO_REVEAL on its own. (Two upward gestures only
    // accumulate when nothing downward interrupts them — see the previous
    // test, and "leaves it hidden" below.)
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(300) // down: hidden
    scrollTo(250) // up: count -> 1
    expect(result.current.hidden).toBe(true)

    scrollTo(300) // down again: count reset -> 0
    scrollTo(250) // up: count -> 1 only, not 2
    expect(result.current.hidden).toBe(true)
  })

  it('up-flick, then down, then a single up-flick leaves it hidden', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(300) // establish hidden
    scrollTo(250) // up-flick: count -> 1
    expect(result.current.hidden).toBe(true)

    scrollTo(320) // down: resets count -> 0
    scrollTo(270) // a single up-flick: count -> 1, still short of reveal
    expect(result.current.hidden).toBe(true)
  })

  it('returning within HIDE_AFTER_PX of the top reveals it regardless of gesture count', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(300) // down: hidden
    scrollTo(250) // up: count -> 1 (not enough to reveal on its own)
    expect(result.current.hidden).toBe(true)

    scrollTo(30) // back near the top (< HIDE_AFTER_PX = 64px)
    expect(result.current.hidden).toBe(false)
  })

  it('does not hide while the header ref contains the focused element', () => {
    const container = document.createElement('div')
    const input = document.createElement('input')
    container.appendChild(input)
    document.body.appendChild(container)
    input.focus()
    expect(document.activeElement).toBe(input)

    const headerRef = { current: container }
    const { result } = renderHook(() => useHideOnScroll(headerRef))

    scrollTo(400) // would hide, if not for the focused control inside it
    expect(result.current.hidden).toBe(false)

    document.body.removeChild(container)
  })

  it('ignores sub-pixel/jitter movement under DELTA_FLOOR_PX', () => {
    const { result } = renderHook(() => useHideOnScroll())
    scrollTo(300) // down: hidden
    scrollTo(302) // +2px, under the floor: no state change
    expect(result.current.hidden).toBe(true)
  })

  it('ignores scroll events from inner scroll containers that do not wrap the header', () => {
    const header = document.createElement('div')
    const innerPopover = document.createElement('div')
    document.body.appendChild(header)
    document.body.appendChild(innerPopover)

    const headerRef = { current: header }
    const { result } = renderHook(() => useHideOnScroll(headerRef))

    Object.defineProperty(innerPopover, 'scrollTop', { value: 250, configurable: true })
    act(() => {
      innerPopover.dispatchEvent(new Event('scroll'))
    })

    expect(result.current.hidden).toBe(false)

    document.body.removeChild(header)
    document.body.removeChild(innerPopover)
  })
})
