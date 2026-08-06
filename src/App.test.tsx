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
    vi.spyOn(api, 'submitPasscode').mockResolvedValue(true)
    vi.spyOn(api, 'fetchRecipes').mockResolvedValue([])

    render(<App />)
    const input = await screen.findByLabelText('Household passcode')
    fireEvent.change(input, { target: { value: 'the-real-passcode' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Recipes' })).toBeInTheDocument())
  })
})
