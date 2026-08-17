import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useVisualViewport } from './useVisualViewport'

/** Minimal fake of the bits of `VisualViewport` this hook touches. */
class FakeVisualViewport extends EventTarget {
  height: number
  offsetTop: number

  constructor(height: number, offsetTop = 0) {
    super()
    this.height = height
    this.offsetTop = offsetTop
  }

  resize(height: number, offsetTop = 0) {
    this.height = height
    this.offsetTop = offsetTop
    this.dispatchEvent(new Event('resize'))
  }
}

const originalVisualViewport = window.visualViewport

afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(window, 'visualViewport', {
    value: originalVisualViewport,
    configurable: true,
  })
})

describe('useVisualViewport — visualViewport present', () => {
  it('reads the initial height/offsetTop and updates on resize', () => {
    const fake = new FakeVisualViewport(600, 0)
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true })

    const { result } = renderHook(() => useVisualViewport())
    expect(result.current).toEqual({ height: 600, offsetTop: 0 })

    act(() => {
      // iOS Safari shrinking the visual viewport when the keyboard opens.
      fake.resize(320, 12)
    })
    expect(result.current).toEqual({ height: 320, offsetTop: 12 })
  })

  it('updates on scroll too', () => {
    const fake = new FakeVisualViewport(600, 0)
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true })

    const { result } = renderHook(() => useVisualViewport())

    act(() => {
      fake.offsetTop = 40
      fake.dispatchEvent(new Event('scroll'))
    })
    expect(result.current.offsetTop).toBe(40)
  })

  it('removes its listeners on unmount', () => {
    const fake = new FakeVisualViewport(600, 0)
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true })
    const removeSpy = vi.spyOn(fake, 'removeEventListener')

    const { unmount } = renderHook(() => useVisualViewport())
    unmount()

    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('scroll', expect.any(Function))
  })
})

describe('useVisualViewport — visualViewport absent (e.g. jsdom)', () => {
  it('falls back to the layout viewport height with a 0 offset, without throwing', () => {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true })

    let result: ReturnType<typeof renderHook<ReturnType<typeof useVisualViewport>, unknown>>['result']
    expect(() => {
      ;({ result } = renderHook(() => useVisualViewport()))
    }).not.toThrow()

    expect(result!.current).toEqual({ height: window.innerHeight, offsetTop: 0 })
  })

  it('still tracks window resize as a fallback', () => {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true })
    const originalHeight = window.innerHeight

    const { result } = renderHook(() => useVisualViewport())
    expect(result.current.height).toBe(originalHeight)

    act(() => {
      Object.defineProperty(window, 'innerHeight', { value: 480, configurable: true })
      window.dispatchEvent(new Event('resize'))
    })
    expect(result.current).toEqual({ height: 480, offsetTop: 0 })

    Object.defineProperty(window, 'innerHeight', { value: originalHeight, configurable: true })
  })

  it('removes its resize listener on unmount', () => {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true })
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const { unmount } = renderHook(() => useVisualViewport())
    unmount()

    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function))
  })
})
