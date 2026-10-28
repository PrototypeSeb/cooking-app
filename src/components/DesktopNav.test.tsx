import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopNav } from './DesktopNav'
import * as router from '../router'

vi.mock('../router', async () => {
  const actual = await vi.importActual<typeof import('../router')>('../router')
  const navigate = vi.fn()
  return {
    ...actual,
    navigate,
    Link: ({ to, children, className, onClick, ...rest }: any) => (
      <a
        {...rest}
        href={to}
        className={className}
        onClick={(e) => {
          e.preventDefault()
          onClick?.()
          navigate(to)
        }}
      >
        {children}
      </a>
    ),
  }
})

describe('DesktopNav — the >=lg rail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders the four tabs plus Settings', () => {
    render(<DesktopNav current="home" onPlus={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grocery' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recipes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pantry' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument()
  })

  it('navigates via the shared router when a tab is clicked', () => {
    render(<DesktopNav current="home" onPlus={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Grocery' }))

    expect(router.navigate).toHaveBeenCalledWith('/grocery')
  })

  it('marks the active tab with aria-current', () => {
    render(<DesktopNav current="grocery" onPlus={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Grocery' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('lights Settings, not Home, when the route is settings', () => {
    render(<DesktopNav current="settings" onPlus={vi.fn()} />)

    // activeTab() maps `settings` to `home` for the phone bar's benefit;
    // the rail has its own Settings row, so Home must NOT light here.
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
  })

  it('lights Settings on cleanup, gaps, and staples sub-routes without double-lighting Home or Pantry', () => {
    const { rerender } = render(<DesktopNav current="cleanup" onPlus={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current')

    rerender(<DesktopNav current="gaps" onPlus={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current')

    rerender(<DesktopNav current="staples" onPlus={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Pantry' })).not.toHaveAttribute('aria-current')
  })

  it('navigates to /settings when Settings is clicked', () => {
    render(<DesktopNav current="home" onPlus={vi.fn()} />)
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    expect(router.navigate).toHaveBeenCalledWith('/settings')
  })

  it('renders no grocery badge at 0 or null, the count at 5, and a 99+ cap at 150', () => {
    const { rerender } = render(<DesktopNav current="home" groceryCount={0} onPlus={vi.fn()} />)
    expect(screen.queryByText('0')).not.toBeInTheDocument()

    rerender(<DesktopNav current="home" groceryCount={null} onPlus={vi.fn()} />)
    expect(screen.queryByText('0')).not.toBeInTheDocument()

    rerender(<DesktopNav current="home" groceryCount={5} onPlus={vi.fn()} />)
    expect(screen.getByText('5')).toBeInTheDocument()

    rerender(<DesktopNav current="home" groceryCount={150} onPlus={vi.fn()} />)
    expect(screen.getByText('99+')).toBeInTheDocument()
  })

  it('fires onPlus from the New button', () => {
    const onPlus = vi.fn()
    render(<DesktopNav current="home" onPlus={onPlus} />)

    fireEvent.click(screen.getByRole('button', { name: 'New' }))

    expect(onPlus).toHaveBeenCalledTimes(1)
  })
})
