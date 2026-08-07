/**
 * Hand-rolled router — no react-router (confirmed with the user during
 * Phase 1 planning; revisited for Phase 2 and still not worth the
 * dependency for five routes plus a redirect). Phase 2A adds Home/Plan/
 * Grocery alongside the existing library/detail routes and the bottom
 * tab bar (§7.2) that navigates between them. Phase 3 adds Pick (§6.4),
 * Pantry (§6.6) and Settings (§6.4.1's off switch + the rotation editor).
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Route =
  | { name: 'home' }
  | { name: 'library' }
  | { name: 'detail'; slug: string }
  | { name: 'plan' }
  | { name: 'grocery' }
  | { name: 'pick' }
  | { name: 'pantry' }
  | { name: 'settings' }
  | { name: 'add' }

export function parsePath(pathname: string): Route {
  const detailMatch = pathname.match(/^\/recipes\/([^/]+)\/?$/)
  if (detailMatch) return { name: 'detail', slug: decodeURIComponent(detailMatch[1]) }
  if (pathname.startsWith('/recipes')) return { name: 'library' }
  if (pathname.startsWith('/plan')) return { name: 'plan' }
  if (pathname.startsWith('/grocery')) return { name: 'grocery' }
  if (pathname.startsWith('/pick')) return { name: 'pick' }
  if (pathname.startsWith('/pantry')) return { name: 'pantry' }
  if (pathname.startsWith('/settings')) return { name: 'settings' }
  if (pathname.startsWith('/add')) return { name: 'add' }
  return { name: 'home' }
}

const RouteContext = createContext<Route>({ name: 'home' })

export function useRoute(): Route {
  return useContext(RouteContext)
}

export function navigate(path: string) {
  window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname))

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState(null, '', '/home')
      setRoute({ name: 'home' })
    }
    const onPopState = () => setRoute(parsePath(window.location.pathname))
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  return <RouteContext.Provider value={route}>{children}</RouteContext.Provider>
}

export function Link({ to, className, children, onClick }: { to: string; className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return // let the browser handle new-tab etc.
        e.preventDefault()
        onClick?.()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
