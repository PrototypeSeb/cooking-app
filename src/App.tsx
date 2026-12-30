import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { checkSession, subscribeUnauthorized } from './lib/api'
import { PasscodeGate } from './components/PasscodeGate'
import { TabBar } from './components/TabBar'
import { DesktopNav } from './components/DesktopNav'
import { DemoBanner } from './components/DemoBanner'
import { InstallBanner } from './components/InstallBanner'
import { PendingChangesIndicator } from './components/PendingChangesIndicator'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Home } from './pages/Home'
import { canGoBack, navigate, RouterProvider, useRoute } from './router'
import { useGroceryNeededCount } from './lib/useGroceryCount'
import { NewPlanPrompt } from './components/NewPlanPrompt'
import { PlusMenu } from './components/PlusMenu'
import { QuickAdd, type QuickAddMode } from './components/QuickAdd'
import { Toast, useToast } from './components/Toast'
import { Toaster } from 'sonner'
import { useIsDesktop } from './lib/useIsDesktop'

// Phase 5 hardening: `Home` is the default landing route and stays eager
// (there's no meaningful "later" to defer it to — it's what every cold
// launch shows first). Everything else loads on demand — confirmed via
// `npm run build` this was previously one 365 KB/105 KB-gzip bundle with
// every screen (CookMode, AddRecipe's importer, Settings) loaded even on a
// Home-only visit. The service worker precaches every chunk after install
// (vite-plugin-pwa's injectManifest reads the real build output, so this
// needed no config change), so this mainly buys back the very first cold
// load before the SW has registered — every visit after that is unaffected.
const RecipeLibrary = lazy(() => import('./pages/RecipeLibrary').then((m) => ({ default: m.RecipeLibrary })))
const RecipeDetail = lazy(() => import('./pages/RecipeDetail').then((m) => ({ default: m.RecipeDetail })))
const Plan = lazy(() => import('./pages/Plan').then((m) => ({ default: m.Plan })))
const Grocery = lazy(() => import('./pages/Grocery').then((m) => ({ default: m.Grocery })))
const Pick = lazy(() => import('./pages/Pick').then((m) => ({ default: m.Pick })))
const Pantry = lazy(() => import('./pages/Pantry').then((m) => ({ default: m.Pantry })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const AddRecipe = lazy(() => import('./pages/AddRecipe').then((m) => ({ default: m.AddRecipe })))
const EditRecipe = lazy(() => import('./pages/EditRecipe').then((m) => ({ default: m.EditRecipe })))
// Phase 8: reached from Settings, not the tab bar — not a daily surface,
// so it stays lazy like every other secondary screen here.
const IngredientCleanup = lazy(() => import('./pages/IngredientCleanup').then((m) => ({ default: m.IngredientCleanup })))
const RecipeGaps = lazy(() => import('./pages/RecipeGaps').then((m) => ({ default: m.RecipeGaps })))
const StaplesPass = lazy(() => import('./pages/StaplesPass').then((m) => ({ default: m.StaplesPass })))
// Session 9: reached from the + menu (create) and a Pantry row (edit) —
// neither is a cold-launch path, so lazy like everything else on this list.
const IngredientEditor = lazy(() => import('./pages/IngredientEditor').then((m) => ({ default: m.IngredientEditor })))

type AuthState = 'checking' | 'authenticated' | 'unauthenticated'

function AppRoutes({ onUnauthorized }: { onUnauthorized: () => void }) {
  const route = useRoute()
  // Only consulted for Recipes, below — a hook call still has to be
  // unconditional (Rules of Hooks), so it lives here rather than inside
  // the `if` that actually uses it.
  const isDesktop = useIsDesktop()

  // §7.3 REVISED (2026-08-25): the library used to live permanently
  // squeezed into a `lg:w-[360px] xl:w-[420px]` master column beside the
  // detail pane, at every visit to Recipes, whether or not a recipe was
  // even open — which is exactly why RecipeLibrary's grid had been capped
  // at 2 columns and its content read as "a very small portion of the
  // window." Recipes is now a full-width library at every breakpoint
  // (`RecipeLibrary`'s own `max-w-6xl` governs its width, same as `sm:`/
  // `md:` always did), and opening a recipe on desktop layers a centered
  // "peek" dialog on top of it instead of stealing most of the window
  // permanently. The library stays mounted underneath the whole time
  // (just CSS-hidden while a peek or the mobile full-screen view is up),
  // so closing it lands you back exactly where you were scrolled/filtered
  // — the one part of the old two-pane reasoning that was worth keeping.
  //
  // Mobile keeps the plain full-screen swap it always had: below `lg:`
  // there's no room for a centered dialog, and `RecipeDetail` replaces the
  // whole screen exactly as before.
  //
  // `isDesktop` (a JS `matchMedia` read, not a Tailwind `lg:` class) is
  // what picks between the two — not CSS visibility on a single shared
  // tree. `RecipeDetail` does its own network fetch and can have its own
  // sheets open (Cook Mode, Add to Plan); mounting BOTH the mobile and
  // desktop versions simultaneously and hiding one with `lg:hidden` would
  // fetch the recipe twice and run two independent instances. Below
  // `lg:`, `RecipeDetail`'s own `max-w-2xl` can also leave real, clickable
  // page margin beside it once the viewport is wider than ~672px but
  // still under 1024px (a tablet, or a wide phone in landscape) — a CSS-
  // only backdrop-click-to-close in that band would catch clicks in that
  // margin and bounce the user out of a recipe they never asked to leave.
  // See `useIsDesktop.ts`'s own docblock for the full reasoning.
  if (route.name === 'library' || route.name === 'detail') {
    const isDetail = route.name === 'detail'
    const closePeek = () => {
      if (canGoBack()) window.history.back()
      else navigate('/recipes')
    }
    return (
      <>
        <div className={isDetail ? 'hidden' : ''}>
          <RecipeLibrary onUnauthorized={onUnauthorized} />
        </div>
        {isDetail && !isDesktop && <RecipeDetail slug={route.slug} onUnauthorized={onUnauthorized} />}
        {isDetail && isDesktop && (
          // Same backdrop-click-to-close convention as every other sheet
          // in this app (AddToPlanSheet, QuickAdd): a `fixed inset-0`
          // click-catcher behind a card that stops its own clicks from
          // bubbling. `overflow-y-auto` on the backdrop itself (not a
          // second scroll container inside the card) so a long recipe
          // scrolls the whole dialog, backdrop included, rather than
          // trapping scroll inside a fixed-height card.
          //
          // Closing goes BACK rather than forward (2026-09-14). The
          // backdrop used to `navigate('/recipes')`, which PUSHES a new
          // history entry: open a recipe from Pick on an iPad and the
          // library renders underneath, so dismissing the dialog landed
          // you on Recipes with the pick session two entries back and no
          // visible route to it. Reported as being "stranded" in a recipe
          // with only the + menu to get back. Same rule as Recipe
          // Detail's own back button (RecipeDetail.tsx's handleBack), so
          // the two close affordances now agree; the `/recipes` fallback
          // survives for a deep link or a cold reload, where there is no
          // in-app history to return to.
          //
          // Known gap, not fixed here: no focus trap and no Escape-to-
          // close. Escape was deliberately left out rather than risking a
          // global keydown listener racing against Cook Mode's or
          // AddToPlanSheet's own key handling, which this pass did not
          // audit closely enough to be sure wouldn't double-fire. Closing
          // via the backdrop or Recipe Detail's own visible back button
          // (no longer `lg:hidden` — see RecipeDetail.tsx) is sufficient
          // for now; a real focus trap is a follow-up if this turns out
          // to matter for keyboard/screen-reader use.
          <div
            className="fixed inset-0 z-30 overflow-y-auto bg-neutral-900/40 lg:left-60"
            onClick={closePeek}
            role="presentation"
          >
            <div
              className="mx-auto my-10 w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-[28px] bg-neutral-0 shadow-2xl shadow-neutral-900/25"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Recipe details"
            >
              <RecipeDetail slug={route.slug} onUnauthorized={onUnauthorized} />
            </div>
          </div>
        )}
      </>
    )
  }

  if (route.name === 'plan') return <Plan onUnauthorized={onUnauthorized} />
  if (route.name === 'grocery') return <Grocery onUnauthorized={onUnauthorized} />
  if (route.name === 'pick') return <Pick onUnauthorized={onUnauthorized} />
  if (route.name === 'pantry') return <Pantry onUnauthorized={onUnauthorized} />
  if (route.name === 'settings') return <Settings onUnauthorized={onUnauthorized} />
  if (route.name === 'add') return <AddRecipe onUnauthorized={onUnauthorized} />
  if (route.name === 'edit') return <EditRecipe slug={route.slug} onUnauthorized={onUnauthorized} />
  if (route.name === 'cleanup') return <IngredientCleanup onUnauthorized={onUnauthorized} />
  if (route.name === 'gaps') return <RecipeGaps onUnauthorized={onUnauthorized} />
  if (route.name === 'staples') return <StaplesPass onUnauthorized={onUnauthorized} />
  if (route.name === 'ingredientNew') return <IngredientEditor onUnauthorized={onUnauthorized} />
  if (route.name === 'ingredientEdit') return <IngredientEditor ingredientId={route.id} onUnauthorized={onUnauthorized} />
  return <Home onUnauthorized={onUnauthorized} />
}

function AppShell({ onUnauthorized }: { onUnauthorized: () => void }) {
  const route = useRoute()
  // Lives in the shell rather than inside TabBar so the badge doesn't
  // remount (and refetch) on every navigation — the tab bar is the one
  // element that survives every route change, and this is the one number
  // that should be true on all of them.
  const groceryCount = useGroceryNeededCount()
  // The + button and the two sheets it can open live here for the same
  // reason: they're reachable from every screen, so they can't belong to
  // any one of them. `grocery.add_manual` and `pantry.set_status` both
  // write through the offline queue, and the grocery one patches the cache
  // optimistically (lib/offline/optimistic.ts) — so whichever screen is
  // mounted underneath updates itself via its cache subscription, with no
  // callback plumbing from here down.
  const [plusOpen, setPlusOpen] = useState(false)
  const [newPlanOpen, setNewPlanOpen] = useState(false)
  const [sheetMode, setSheetMode] = useState<QuickAddMode | null>(null)
  const { message, flash } = useToast()

  // iOS WebKit viewport & keyboard discipline:
  // 1. When an input/textarea/select blurs, realign the visual viewport with
  //    the layout viewport both immediately and after the ~250ms iOS keyboard
  //    dismiss animation completes so fixed chrome (TabBar) never stays
  //    stranded mid-screen over content.
  // 2. When scrolling the page via touch while a search/text input is focused,
  //    blur the input so iOS doesn't keep the layout viewport in keyboard-open
  //    mode while the user scrolls downwards through content.
  useEffect(() => {
    const isFormField = (el: EventTarget | Element | null): el is HTMLElement =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement

    const realignViewport = () => {
      if (
        typeof window !== 'undefined' &&
        typeof window.scrollTo === 'function' &&
        !navigator.userAgent.includes('jsdom')
      ) {
        try {
          window.scrollTo(0, window.scrollY)
        } catch {}
      }
    }

    const timers = new Set<ReturnType<typeof setTimeout>>()
    const scheduleRealign = (delayMs: number) => {
      const id = setTimeout(() => {
        timers.delete(id)
        if (!isFormField(document.activeElement)) {
          realignViewport()
        }
      }, delayMs)
      timers.add(id)
    }

    const handleFocusOut = (e: FocusEvent) => {
      if (isFormField(e.target)) {
        realignViewport()
        scheduleRealign(120)
        scheduleRealign(320)
      }
    }

    const handleTouchMove = (e: TouchEvent) => {
      const active = document.activeElement
      if (
        (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
        e.target instanceof Node &&
        !active.contains(e.target)
      ) {
        active.blur()
      }
    }

    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    const handleViewportResize = () => {
      if (vv && vv.offsetTop !== 0 && !isFormField(document.activeElement)) {
        realignViewport()
      }
    }

    window.addEventListener('focusout', handleFocusOut)
    window.addEventListener('touchmove', handleTouchMove, { passive: true })
    vv?.addEventListener('resize', handleViewportResize)
    return () => {
      window.removeEventListener('focusout', handleFocusOut)
      window.removeEventListener('touchmove', handleTouchMove)
      vv?.removeEventListener('resize', handleViewportResize)
      for (const id of timers) clearTimeout(id)
    }
  }, [])
  // Keyed so switching screens always mounts a fresh boundary — a crash on
  // one screen shouldn't follow you to the next, and shouldn't take the
  // chrome (InstallBanner/indicator/TabBar) down with it either, which is
  // exactly what happened with no boundary at all (see ErrorBoundary.tsx).
  const routeKey =
    route.name === 'detail' || route.name === 'edit'
      ? `${route.name}:${route.slug}`
      : route.name === 'ingredientEdit'
        ? `${route.name}:${route.id}`
        : route.name
  return (
    <>
      {/* `lg:pl-60` offsets content for DesktopNav's fixed 240px (`w-60`)
          rail — the rail doesn't reserve its own layout space since it's
          `fixed`. Overlays/chrome below (PendingChangesIndicator, the
          PlusMenu/QuickAdd sheets, Toast) are deliberately outside this
          wrapper — they already position themselves relative to the full
          viewport, not the content column. */}
      <div className="lg:pl-60">
        <InstallBanner />
        <DemoBanner />
        <ErrorBoundary key={routeKey}>
          {/* A lazy chunk that fails to load (offline mid-navigation, a stale
              deploy reference) throws during render, same as any other render
              error — the ErrorBoundary above already catches that; this
              Suspense only covers the ordinary "chunk is still downloading"
              case. No spinner: same reasoning as the `authState === 'checking'`
              blank screen below — a lazy chunk is typically sub-100ms once
              precached, and a flash of blank beats a flash of spinner. */}
          <Suspense fallback={null}>
            <AppRoutes onUnauthorized={onUnauthorized} />
          </Suspense>
        </ErrorBoundary>
      </div>
      <PendingChangesIndicator />
      <DesktopNav current={route.name} groceryCount={groceryCount} onPlus={() => setPlusOpen(true)} />
      <TabBar current={route.name} groceryCount={groceryCount} onPlus={() => setPlusOpen(true)} />

      {plusOpen && (
        <PlusMenu
          onClose={() => setPlusOpen(false)}
          onQuickAdd={() => {
            setPlusOpen(false)
            setSheetMode('add')
          }}
          onMarkOut={() => {
            setPlusOpen(false)
            setSheetMode('out')
          }}
          onNewPlan={() => {
            setPlusOpen(false)
            setNewPlanOpen(true)
          }}
        />
      )}
      {newPlanOpen && <NewPlanPrompt onClose={() => setNewPlanOpen(false)} />}
      {sheetMode && (
        <QuickAdd
          mode={sheetMode}
          onClose={() => setSheetMode(null)}
          onAdded={(message) => {
            setSheetMode(null)
            flash(message)
          }}
        />
      )}
      <Toast message={message} />
      <Toaster
        position="bottom-center"
        offset="calc(env(safe-area-inset-bottom) + 88px)"
        toastOptions={{
          unstyled: true,
          classNames: {
            toast:
              'flex w-fit max-w-[calc(100vw-24px)] items-center gap-3 rounded-full bg-neutral-800 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-neutral-900/25',
            actionButton:
              'ml-1 inline-flex min-h-8 shrink-0 items-center rounded-full bg-sage-700 px-3 text-xs font-bold text-white hover:bg-sage-600',
            title: 'leading-snug',
          },
        }}
      />
    </>
  )
}

function App() {
  const [authState, setAuthState] = useState<AuthState>('checking')

  useEffect(() => {
    checkSession()
      .then((ok) => setAuthState(ok ? 'authenticated' : 'unauthenticated'))
      .catch(() => setAuthState('unauthenticated'))
  }, [])

  const handleUnauthorized = useCallback(() => setAuthState('unauthenticated'), [])

  // §8.4a: fetchPlan/fetchGroceryList's stale-while-revalidate background
  // refresh (api.ts) can discover an expired session with nothing awaiting
  // its result — `subscribeUnauthorized` is the one channel that still
  // routes that back to the same logout path a foreground 401 already used.
  useEffect(() => subscribeUnauthorized(handleUnauthorized), [handleUnauthorized])

  if (authState === 'checking') {
    return <main className="flex min-h-svh items-center justify-center bg-neutral-50" />
  }

  if (authState === 'unauthenticated') {
    return <PasscodeGate onSuccess={() => setAuthState('authenticated')} />
  }

  return (
    <ErrorBoundary>
      <div className="min-h-svh bg-neutral-50">
        <RouterProvider>
          <AppShell onUnauthorized={handleUnauthorized} />
        </RouterProvider>
      </div>
    </ErrorBoundary>
  )
}

export default App
