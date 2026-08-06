/**
 * Hand-rolled router — no react-router this phase (confirmed with the
 * user during planning). Phase 1 has exactly two real routes plus a
 * redirect; a dependency for that is more surface than value right now.
 * Revisit once Phase 2 adds Plan/Grocery/Pantry and the bottom tab bar.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Route = { name: 'library' } | { name: 'detail'; slug: string }

export function parsePath(pathname: string): Route {
  const detailMatch = pathname.match(/^\/recipes\/([^/]+)\/?$/)
  if (detailMatch) return { name: 'detail', slug: decodeURIComponent(detailMatch[1]) }
  return { name: 'library' }
}

const RouteContext = createContext<Route>({ name: 'library' })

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
      window.history.replaceState(null, '', '/recipes')
      setRoute({ name: 'library' })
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
