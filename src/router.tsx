/**
 * Hand-rolled router — no react-router (confirmed with the user during
 * Phase 1 planning; revisited for Phase 2 and still not worth the
 * dependency for five routes plus a redirect). Phase 2A adds Home/Plan/
 * Grocery alongside the existing library/detail routes and the bottom
 * tab bar (§7.2) that navigates between them. Phase 3 adds Pick (§6.4),
 * Pantry (§6.6) and Settings (§6.4.1's off switch + the rotation editor).
 *
 * `navDepth` / `canGoBack()` (Phase 6, Fix A): Recipe Detail's back control
 * needs to know whether `window.history.back()` actually has an in-app
 * screen to land on, or whether the detail page was opened cold (a deep
 * link, a PWA home-screen launch, or a plain reload) — in which case
 * `back()` would either land outside the app or do nothing, and the
 * fallback has to be an explicit `navigate('/recipes')` instead.
 * `document.referrer` and `history.length` were both considered and
 * rejected: `document.referrer` is frequently empty for perfectly ordinary
 * in-app navigation inside an installed PWA (no real browser chrome driving
 * it), and `history.length` doesn't reset on reload and isn't scoped to
 * this app's own navigation, so it overcounts. A depth counter avoids both
 * problems by construction — it lives in this module's memory, so any cold
 * load starts it at 0, and it only moves in response to navigation this
 * router itself performed. `navigate()` already dispatches a *synthetic*
 * `popstate` to update `route` (real `pushState` doesn't fire one) — that
 * synthetic dispatch must NOT also decrement the counter it just
 * incremented, so `suppressNextPopDepthChange` marks it as already
 * accounted for. Only a *real* `popstate` (browser back/forward gesture, or
 * `window.history.back()`) decrements.
 */
import { createContext, useContext, useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react'

export type Route =
  | { name: 'home' }
  | { name: 'library' }
  | { name: 'detail'; slug: string }
  | { name: 'edit'; slug: string }
  | { name: 'plan' }
  | { name: 'grocery' }
  | { name: 'pick' }
  | { name: 'pantry' }
  | { name: 'settings' }
  | { name: 'add' }
  | { name: 'cleanup' }
  // Session 11 — the other two halves of Settings' "what's missing" hub.
  | { name: 'gaps' }
  | { name: 'staples' }
  // Session 9: a dedicated ingredient editor, reachable from the + menu
  // ('new') and from a Pantry row's expand panel ('edit'). Two route names
  // rather than one param'd route with an optional id, matching how
  // 'detail'/'edit' are already split for recipes just above.
  | { name: 'ingredientNew' }
  | { name: 'ingredientEdit'; id: number }

function safeDecodeSlug(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

export function parsePath(pathname: string): Route {
  // Matched before the plain detail route below — otherwise `/edit` would
  // just fall into detailMatch's `[^/]+` and get swallowed as part of the
  // slug, or (once that failed) fall through to the bare library route.
  const editMatch = pathname.match(/^\/recipes\/([^/]+)\/edit\/?$/)
  if (editMatch) {
    const slug = safeDecodeSlug(editMatch[1])
    if (slug !== null) return { name: 'edit', slug }
    return { name: 'library' }
  }
  const detailMatch = pathname.match(/^\/recipes\/([^/]+)\/?$/)
  if (detailMatch) {
    const slug = safeDecodeSlug(detailMatch[1])
    if (slug !== null) return { name: 'detail', slug }
    return { name: 'library' }
  }
  if (pathname.startsWith('/recipes')) return { name: 'library' }
  if (pathname.startsWith('/plan')) return { name: 'plan' }
  if (pathname.startsWith('/grocery')) return { name: 'grocery' }
  if (pathname.startsWith('/pick')) return { name: 'pick' }
  if (pathname.startsWith('/pantry')) return { name: 'pantry' }
  if (pathname.startsWith('/settings')) return { name: 'settings' }
  if (pathname.startsWith('/add')) return { name: 'add' }
  if (pathname.startsWith('/cleanup')) return { name: 'cleanup' }
  if (pathname.startsWith('/gaps')) return { name: 'gaps' }
  if (pathname.startsWith('/staples')) return { name: 'staples' }
  // Matched before the generic '/ingredients' prefix check below, same
  // reasoning as editMatch above: '/ingredients/new' has no numeric id to
  // parse, and '/ingredients/:id/edit' does.
  if (pathname.match(/^\/ingredients\/new\/?$/)) return { name: 'ingredientNew' }
  const ingredientEditMatch = pathname.match(/^\/ingredients\/(\d+)\/edit\/?$/)
  if (ingredientEditMatch) return { name: 'ingredientEdit', id: Number(ingredientEditMatch[1]) }
  return { name: 'home' }
}

const RouteContext = createContext<Route>({ name: 'home' })

export function useRoute(): Route {
  return useContext(RouteContext)
}

let navDepth = 0
let suppressNextPopDepthChange = false

export function navigate(path: string) {
  navDepth += 1
  suppressNextPopDepthChange = true
  window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/**
 * True once `navigate()` has pushed at least one in-app entry that hasn't
 * since been popped — i.e. there's somewhere in-app for
 * `window.history.back()` to land. See the module docblock above for why
 * this exists instead of `document.referrer`/`history.length`.
 */
export function canGoBack(): boolean {
  return navDepth > 0
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname))

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState(null, '', '/home')
      setRoute({ name: 'home' })
    }
    const onPopState = () => {
      if (suppressNextPopDepthChange) {
        // navigate()'s own synthetic dispatch — already accounted for by
        // the increment in navigate() itself, so this is not a real pop.
        suppressNextPopDepthChange = false
      } else {
        navDepth = Math.max(0, navDepth - 1)
      }
      setRoute(parsePath(window.location.pathname))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  return <RouteContext.Provider value={route}>{children}</RouteContext.Provider>
}

/**
 * `rest` forwards ordinary anchor attributes (`aria-current`, `title`,
 * `aria-label`, …) through to the `<a>`. Added for `DesktopNav`'s Settings
 * row, which needs `aria-current="page"` on the link itself — without this
 * the only place to hang it was the wrapping `<li>`, which is not where a
 * screen reader looks for it. `href`/`className`/`onClick` stay explicit
 * above the spread so `rest` can never override the navigation behaviour.
 */
export function Link({
  to,
  className,
  children,
  onClick,
  ...rest
}: { to: string; className?: string; children: ReactNode; onClick?: () => void } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href' | 'className' | 'children' | 'onClick'
>) {
  return (
    <a
      {...rest}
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
