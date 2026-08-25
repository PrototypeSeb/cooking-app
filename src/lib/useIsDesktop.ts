import { useEffect, useState } from 'react'

const QUERY = '(min-width: 1024px)'

/**
 * Tracks Tailwind's `lg:` breakpoint (1024px) as a JS boolean, for the rare
 * case where a component needs to mount a genuinely DIFFERENT subtree per
 * breakpoint rather than just CSS-hide one of two always-mounted copies.
 * Recipe Detail (App.tsx) is the case this was built for: mobile needs a
 * plain full-screen route, desktop needs a centered peek dialog over the
 * (now full-width) library, and CSS-hiding one copy instead of choosing
 * would mount two independent `RecipeDetail` instances — double-fetching
 * the recipe, and (worse) letting a click inside the mobile copy's content
 * bubble to a desktop-only backdrop handler that was never meant to be
 * "live" at that width, since below `lg:` `RecipeDetail`'s own `max-w-2xl`
 * can leave real, clickable page margin beside it once the viewport is
 * wider than ~672px but still under 1024px (a tablet, or a wide phone in
 * landscape) — exactly the width band this hook exists to get right.
 *
 * `useHideOnScroll.ts` has its own private copy of this same matchMedia-
 * gate pattern; this is the general-purpose version for anyone who needs
 * the boolean itself rather than a scroll behavior gated by it.
 *
 * `matchMedia?.(...)` is optional-chained because jsdom has no
 * `window.matchMedia` — an unguarded call breaks every test that mounts a
 * consumer. Falls back to `false` (assume mobile/tablet) when it's absent.
 * Prefers `addEventListener`/`removeEventListener` on the MediaQueryList,
 * falling back to the legacy `addListener`/`removeListener` pair for older
 * WebKit — Safari is this app's primary real browser.
 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia?.(QUERY).matches ?? false)

  useEffect(() => {
    const mql = window.matchMedia?.(QUERY)
    if (!mql) return
    const onChange = () => setIsDesktop(mql.matches)
    if (mql.addEventListener) mql.addEventListener('change', onChange)
    else mql.addListener(onChange)
    return () => {
      if (mql.removeEventListener) mql.removeEventListener('change', onChange)
      else mql.removeListener(onChange)
    }
  }, [])

  return isDesktop
}
