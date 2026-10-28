import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWakeLock } from './useWakeLock'

interface MockSentinel {
  released: boolean
  release: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  triggerSystemRelease: () => void
}

function createMockSentinel(): MockSentinel {
  const listeners = new Set<() => void>()
  const sentinel: MockSentinel = {
    released: false,
    release: vi.fn(async () => {
      sentinel.released = true
      for (const fn of listeners) fn()
    }),
    addEventListener: vi.fn((event: string, fn: () => void) => {
      if (event === 'release') listeners.add(fn)
    }),
    removeEventListener: vi.fn((event: string, fn: () => void) => {
      if (event === 'release') listeners.delete(fn)
    }),
    triggerSystemRelease: () => {
      sentinel.released = true
      for (const fn of listeners) fn()
    },
  }
  return sentinel
}

describe('useWakeLock', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'wakeLock')
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('reports unsupported and never throws when navigator.wakeLock is absent', () => {
    expect('wakeLock' in navigator).toBe(false)
    const { result } = renderHook(() => useWakeLock(true))
    expect(result.current.supported).toBe(false)
    expect(result.current.status).toBe('unsupported')
  })

  it('starts off when enabled is false', () => {
    const sentinel = createMockSentinel()
    const request = vi.fn().mockResolvedValue(sentinel)
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    const { result } = renderHook(() => useWakeLock(false))
    expect(result.current.supported).toBe(true)
    expect(result.current.status).toBe('off')
    expect(request).not.toHaveBeenCalled()
  })

  it('transitions requesting -> held -> released -> held across visibility changes and releases on unmount', async () => {
    const s1 = createMockSentinel()
    const s2 = createMockSentinel()
    const request = vi.fn().mockResolvedValueOnce(s1).mockResolvedValueOnce(s2)
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    const { result, unmount } = renderHook(() => useWakeLock(true))
    expect(result.current.status).toBe('requesting')

    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.status).toBe('held')
    expect(request).toHaveBeenCalledTimes(1)

    // System releases the lock when page is hidden
    act(() => {
      s1.triggerSystemRelease()
    })
    expect(result.current.status).toBe('released')

    // Returning to visible re-acquires the lock
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(request).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('held')

    unmount()
    expect(s2.release).toHaveBeenCalledTimes(1)
  })

  it('transitions to denied when request rejects and retries on visibilitychange to visible', async () => {
    const sentinel = createMockSentinel()
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValueOnce(sentinel)
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    const { result } = renderHook(() => useWakeLock(true))
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.status).toBe('denied')

    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(result.current.status).toBe('held')
  })

  it('immediately releases a sentinel that resolves after unmount (cancelled guard)', async () => {
    let resolveLock!: (s: MockSentinel) => void
    const sentinel = createMockSentinel()
    const request = vi.fn(
      () =>
        new Promise<MockSentinel>((r) => {
          resolveLock = r
        }),
    )
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    const { unmount } = renderHook(() => useWakeLock(true))
    unmount()

    await act(async () => {
      resolveLock(sentinel)
      await Promise.resolve()
    })
    expect(sentinel.release).toHaveBeenCalledTimes(1)
  })
})

