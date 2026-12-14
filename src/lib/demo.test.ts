import { afterEach, describe, expect, it } from 'vitest'
import { formatStoreName, isDemoMode, setDemoMode, subscribeDemoMode } from './demo'

afterEach(() => {
  setDemoMode(false)
})

describe('demo mode state & store display mapping', () => {
  it('returns raw household store names when demo mode is off', () => {
    setDemoMode(false)
    expect(isDemoMode()).toBe(false)
    expect(formatStoreName('Food Lion')).toBe('Food Lion')
    expect(formatStoreName('GMart')).toBe('GMart')
    expect(formatStoreName('Aldi')).toBe('Aldi')
    expect(formatStoreName('Compare Foods')).toBe('Compare Foods')
    expect(formatStoreName("Sam's Club")).toBe("Sam's Club")
    expect(formatStoreName(null)).toBe('Other')
  })

  it('maps regional store names to universal demo labels when demo mode is on', () => {
    setDemoMode(true)
    expect(isDemoMode()).toBe(true)
    expect(formatStoreName('Food Lion')).toBe('Main Market')
    expect(formatStoreName('GMart')).toBe('Asian Market')
    expect(formatStoreName('Aldi')).toBe('Budget Grocer')
    expect(formatStoreName('Compare Foods')).toBe('Latin Market')
    expect(formatStoreName("Sam's Club")).toBe('Warehouse Club')
    expect(formatStoreName('Online')).toBe('Online')
    expect(formatStoreName(null)).toBe('Other')
  })

  it('notifies subscribers when demo mode flips', () => {
    const seen: boolean[] = []
    const unsub = subscribeDemoMode((v) => seen.push(v))
    setDemoMode(true)
    setDemoMode(true) // idempotent — no duplicate notification
    setDemoMode(false)
    unsub()
    setDemoMode(true)
    expect(seen).toEqual([true, false])
  })
})
