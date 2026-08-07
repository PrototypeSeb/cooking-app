import { describe, expect, it } from 'vitest'
import { parsePath } from './router'

describe('parsePath', () => {
  it('parses a recipe detail path', () => {
    expect(parsePath('/recipes/pollo-guisado')).toEqual({ name: 'detail', slug: 'pollo-guisado' })
  })

  it('parses a detail path with a trailing slash', () => {
    expect(parsePath('/recipes/pollo-guisado/')).toEqual({ name: 'detail', slug: 'pollo-guisado' })
  })

  it('decodes an encoded slug', () => {
    expect(parsePath('/recipes/caf%C3%A9')).toEqual({ name: 'detail', slug: 'café' })
  })

  it('falls back to library for the library path itself', () => {
    expect(parsePath('/recipes')).toEqual({ name: 'library' })
  })

  it('parses the plan path', () => {
    expect(parsePath('/plan')).toEqual({ name: 'plan' })
  })

  it('parses the grocery path', () => {
    expect(parsePath('/grocery')).toEqual({ name: 'grocery' })
  })

  it('falls back to home for the home path itself', () => {
    expect(parsePath('/home')).toEqual({ name: 'home' })
  })

  it('falls back to home for an unknown path', () => {
    expect(parsePath('/something-else')).toEqual({ name: 'home' })
  })
})
