import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canGoBack, navigate, parsePath, RouterProvider } from './router'

/** Every real pop goes through RouterProvider's listener, which calls
 *  React's `setRoute` — wrap in `act()` so the state update is flushed
 *  synchronously and doesn't warn. */
function dispatchPop() {
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}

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

  it('parses the cleanup path', () => {
    expect(parsePath('/cleanup')).toEqual({ name: 'cleanup' })
  })

  it('falls back to home for the home path itself', () => {
    expect(parsePath('/home')).toEqual({ name: 'home' })
  })

  it('falls back to home for an unknown path', () => {
    expect(parsePath('/something-else')).toEqual({ name: 'home' })
  })

  it('parses the new-ingredient path', () => {
    expect(parsePath('/ingredients/new')).toEqual({ name: 'ingredientNew' })
  })

  it('parses an ingredient edit path, with a numeric id', () => {
    expect(parsePath('/ingredients/42/edit')).toEqual({ name: 'ingredientEdit', id: 42 })
  })

  it('parses an ingredient edit path with a trailing slash', () => {
    expect(parsePath('/ingredients/42/edit/')).toEqual({ name: 'ingredientEdit', id: 42 })
  })

  it('does not throw on malformed percent-encoded recipe slugs', () => {
    expect(parsePath('/recipes/%E0%A4%A')).toEqual({ name: 'library' })
    expect(parsePath('/recipes/%E0%A4%A/edit')).toEqual({ name: 'library' })
  })
})

/**
 * `navDepth` is module state (see router.tsx's header) that outlives any
 * one test in this file, so these assertions are all written as *relative*
 * transitions (a navigate()/pop pair restores whatever depth existed
 * before it) rather than depending on an absolute starting value — order-
 * independent regardless of what an earlier test in this describe left
 * behind. Each test mounts exactly one RouterProvider (the only thing that
 * registers the real-popstate listener that decrements depth) and tears it
 * down via `cleanup()`, so a stray extra listener can't double-decrement.
 */
describe('navigate() / canGoBack() — Fix A in-app history depth', () => {
  beforeEach(() => {
    render(<RouterProvider>{null}</RouterProvider>)
  })

  afterEach(() => {
    cleanup()
  })

  it('navigate() makes canGoBack() true, and a real pop undoes exactly that', () => {
    const depthBefore = canGoBack()
    act(() => navigate('/recipes/pollo-guisado'))
    expect(canGoBack()).toBe(true)
    dispatchPop()
    expect(canGoBack()).toBe(depthBefore)
  })

  it("navigate()'s own synthetic popstate (used to update the route) does not also consume the depth it just added", () => {
    const depthBefore = canGoBack()
    act(() => navigate('/pick'))
    act(() => navigate('/recipes/pollo-guisado'))
    // If the synthetic dispatch inside navigate() weren't distinguished
    // from a real one, these two navigate() calls would net to zero.
    expect(canGoBack()).toBe(true)
    dispatchPop()
    dispatchPop()
    expect(canGoBack()).toBe(depthBefore)
  })

  it('never reports true after being drained to zero, even with an extra real pop past it', () => {
    while (canGoBack()) dispatchPop()
    dispatchPop()
    expect(canGoBack()).toBe(false)
    act(() => navigate('/recipes/x'))
    expect(canGoBack()).toBe(true)
    dispatchPop() // restore to zero
  })
})
