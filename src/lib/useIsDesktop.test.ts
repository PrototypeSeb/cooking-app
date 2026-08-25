import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIsDesktop } from './useIsDesktop'

/** Minimal fake of the modern `MediaQueryList` shape (`addEventListener`,
 * inherited from `EventTarget`) — used by the "matchMedia present" tests
 * below. The legacy-fallback test further down uses a different, plainer
 * fake instead; see its own comment for why. */
class FakeMediaQueryList extends EventTarget {
  matches: boolean

  constructor(matches: boolean) {
    super()
    this.matches = matches
  }

  setMatches(matches: boolean) {
    this.matches = matches
    this.dispatchEvent(new Event('change'))
  }
}

const originalMatchMedia = window.matchMedia

afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(window, 'matchMedia', { value: originalMatchMedia, configurable: true })
})

describe('useIsDesktop — no matchMedia (this app’s real jsdom test environment)', () => {
  it('defaults to false rather than throwing, so every consumer test stays green', () => {
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true })
    const { result } = renderHook(() => useIsDesktop())
    expect(result.current).toBe(false)
  })
})

describe('useIsDesktop — matchMedia present', () => {
  it('reads the initial match state', () => {
    const mql = new FakeMediaQueryList(true)
    Object.defineProperty(window, 'matchMedia', { value: () => mql, configurable: true })
    const { result } = renderHook(() => useIsDesktop())
    expect(result.current).toBe(true)
  })

  it('updates on a change event — crossing the breakpoint by resizing', () => {
    const mql = new FakeMediaQueryList(false)
    Object.defineProperty(window, 'matchMedia', { value: () => mql, configurable: true })
    const { result } = renderHook(() => useIsDesktop())
    expect(result.current).toBe(false)

    act(() => mql.setMatches(true))
    expect(result.current).toBe(true)
  })

  it('falls back to the legacy addListener/removeListener pair when addEventListener is unavailable (older WebKit)', () => {
    // A plain object, deliberately NOT an EventTarget — real legacy WebKit
    // has no addEventListener/removeEventListener on MediaQueryList at
    // all, so a fake that still inherits them (e.g. by shadowing them with
    // `undefined` on an EventTarget subclass) would let `addListener`'s own
    // implementation quietly call the inherited method instead of proving
    // the hook's fallback path actually runs.
    let onChange: ((e: { matches: boolean }) => void) | null = null
    const addListener = vi.fn((cb: (e: { matches: boolean }) => void) => {
      onChange = cb
    })
    const removeListener = vi.fn(() => {
      onChange = null
    })
    const mql = {
      matches: false,
      addListener,
      removeListener,
    }
    Object.defineProperty(window, 'matchMedia', { value: () => mql, configurable: true })

    const { result, unmount } = renderHook(() => useIsDesktop())
    expect(addListener).toHaveBeenCalled()

    act(() => {
      mql.matches = true
      onChange?.({ matches: true })
    })
    expect(result.current).toBe(true)

    unmount()
    expect(removeListener).toHaveBeenCalled()
  })
})
