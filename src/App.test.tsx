import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import * as api from './lib/api'

describe('App', () => {
  beforeEach(() => {
    window.history.pushState(null, '', '/recipes')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the passcode gate when there is no valid session', async () => {
    vi.spyOn(api, 'checkSession').mockResolvedValue(false)
    render(<App />)
    expect(await screen.findByLabelText('Household passcode')).toBeInTheDocument()
  })

  it('shows the recipe library after a valid session is confirmed', async () => {
    vi.spyOn(api, 'checkSession').mockResolvedValue(true)
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Recipes' })).toBeInTheDocument()
  })

  it('reveals the library once the correct passcode is submitted', async () => {
    vi.spyOn(api, 'checkSession').mockResolvedValue(false)
    vi.spyOn(api, 'submitPasscodeResult').mockResolvedValue('ok')
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<App />)
    const input = await screen.findByLabelText('Household passcode')
    fireEvent.change(input, { target: { value: 'the-real-passcode' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Recipes' })).toBeInTheDocument())
  })

  it('distinguishes a wrong passcode from a server/network error', async () => {
    vi.spyOn(api, 'checkSession').mockResolvedValue(false)
    const submitSpy = vi.spyOn(api, 'submitPasscodeResult').mockResolvedValueOnce('invalid').mockResolvedValueOnce('error')

    render(<App />)
    const input = await screen.findByLabelText('Household passcode')
    fireEvent.change(input, { target: { value: '0000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }))

    expect(await screen.findByText("That passcode didn't work — try again.")).toBeInTheDocument()
    expect(input).toHaveValue('')

    fireEvent.change(input, { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }))

    expect(
      await screen.findByText("Couldn't reach the server — check your connection and try again."),
    ).toBeInTheDocument()
    expect(input).toHaveValue('1234')
    expect(submitSpy).toHaveBeenCalledTimes(2)
  })

  it('renders both the phone tab bar and the desktop rail — CSS (lg:hidden / hidden lg:flex) switches between them, which jsdom does not evaluate, so both are expected in the DOM at once', async () => {
    vi.spyOn(api, 'checkSession').mockResolvedValue(true)
    // Routed to /home rather than /recipes: the chrome (TabBar/DesktopNav)
    // this test cares about lives outside AppRoutes/ErrorBoundary either
    // way, but /recipes currently throws in this test environment for an
    // unrelated reason (RecipeLibrary's `useHideOnScroll` desktop gate
    // calls `window.matchMedia`, which jsdom doesn't implement here) —
    // not something this task owns or should paper over.
    window.history.pushState(null, '', '/home')
    render(<App />)

    // TabBar's phone nav (aria-label="Primary") and DesktopNav's rail
    // (aria-label="Sidebar", which itself contains a nested nav also
    // labelled "Primary") both exist in the tree simultaneously.
    expect(await screen.findByRole('complementary', { name: 'Sidebar' })).toBeInTheDocument()
    expect(screen.getAllByRole('navigation', { name: 'Primary' })).toHaveLength(2)
  })

  it('opens the desktop recipe peek as a dialog and closes on Escape', async () => {
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('1024px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      vi.spyOn(api, 'checkSession').mockResolvedValue(true)
      vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])
      vi.spyOn(api, 'fetchRecipeDetail').mockRejectedValue(new Error('offline'))
      window.history.pushState(null, '', '/recipes/test-soup')

      render(<App />)
      expect(await screen.findByRole('dialog', { name: 'Recipe details' })).toBeInTheDocument()

      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() => expect(window.location.pathname).toBe('/recipes'))
    } finally {
      window.matchMedia = origMatchMedia
    }
  })
})
