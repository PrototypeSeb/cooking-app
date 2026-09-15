import { afterEach, describe, expect, it, vi } from 'vitest'
import { PICK_SESSION_STORAGE_KEY, readPickSession } from './pickSession'

afterEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('readPickSession', () => {
  it('returns null when nothing is stored', () => {
    expect(readPickSession()).toBeNull()
  })

  it('reports a board with nothing added yet', () => {
    sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, JSON.stringify({ result: { cards: [] }, added: [] }))
    expect(readPickSession()).toEqual({ addedCount: 0, hasBoard: true })
  })

  it('counts what was added', () => {
    sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, JSON.stringify({ result: { cards: [] }, added: [1, 2, 3] }))
    expect(readPickSession()?.addedCount).toBe(3)
  })

  it('returns null for a session holding neither a board nor additions', () => {
    // `finish()` clears the key outright, but a session that was never run
    // (filters touched, nothing fetched) would otherwise offer a "back to
    // planning" row leading to an empty screen.
    sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, JSON.stringify({ result: null, added: [] }))
    expect(readPickSession()).toBeNull()
  })

  it('survives malformed JSON rather than throwing into the render', () => {
    sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, '{ not json')
    expect(readPickSession()).toBeNull()
  })

  it('survives storage that throws — Safari private mode', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(readPickSession()).toBeNull()
  })
})
