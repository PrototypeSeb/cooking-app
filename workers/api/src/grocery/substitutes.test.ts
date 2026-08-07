import { describe, expect, it } from 'vitest'
import { addSubstitute } from './substitutes'

describe('addSubstitute', () => {
  it('adds a new id to an empty list', () => {
    expect(addSubstitute([], 5)).toEqual([5])
  })

  it('appends to an existing list, sorted', () => {
    expect(addSubstitute([1, 9], 5)).toEqual([1, 5, 9])
  })

  it('does not duplicate an id already present', () => {
    expect(addSubstitute([1, 5, 9], 5)).toEqual([1, 5, 9])
  })
})
