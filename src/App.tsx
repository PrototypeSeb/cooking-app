import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { checkSession, subscribeUnauthorized } from './lib/api'
import { PasscodeGate } from './components/PasscodeGate'
import { TabBar } from './components/TabBar'
import { DesktopNav } from './components/DesktopNav'
import { InstallBanner } from './components/InstallBanner'
import { PendingChangesIndicator } from './components/PendingChangesIndicator'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Home } from './pages/Home'
import { RouterProvider, useRoute } from './router'
import { useGroceryNeededCount } from './lib/useGroceryCount'
import { PlusMenu } from './components/PlusMenu'
import { QuickAdd, type QuickAddMode } from './components/QuickAdd'
import { Toast, useToast } from './components/Toast'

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

type AuthState = 'checking' | 'authenticated' | 'unauthenticated'

function AppRoutes({ onUnauthorized }: { onUnauthorized: () => void }) {
  const route = useRoute()

  // §7.3: iPad/desktop get a two-pane master/detail layout for Recipes —
  // the library stays mounted on the left so switching recipes doesn't
  // re-fetch or re-scroll it. Phone (below `lg`) shows one screen at a
  // time instead. Home/Plan/Grocery are single full-width surfaces at
  // every breakpoint — the master/detail split is a Recipes-only pattern.
  if (route.name === 'library' || route.name === 'detail') {
    return (
      <div className="lg:flex lg:h-svh lg:overflow-hidden">
        <div className={`lg:h-svh lg:w-[360px] xl:w-[420px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-neutral-200 ${route.name === 'detail' ? 'hidden lg:block' : ''}`}>
          <RecipeLibrary onUnauthorized={onUnauthorized} />
        </div>
        <div className="lg:h-svh lg:flex-1 lg:overflow-y-auto">
          {route.name === 'detail' ? (
            <RecipeDetail slug={route.slug} onUnauthorized={onUnauthorized} />
          ) : (
            <div className="hidden items-center justify-center text-sm text-neutral-600 lg:flex lg:h-full">
              Select a recipe
            </div>
          )}
        </div>
      </div>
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
  const [sheetMode, setSheetMode] = useState<QuickAddMode | null>(null)
  const { message, flash } = useToast()
  // Keyed so switching screens always mounts a fresh boundary — a crash on
  // one screen shouldn't follow you to the next, and shouldn't take the
  // chrome (InstallBanner/indicator/TabBar) down with it either, which is
  // exactly what happened with no boundary at all (see ErrorBoundary.tsx).
  const routeKey = route.name === 'detail' || route.name === 'edit' ? `${route.name}:${route.slug}` : route.name
  return (
    <>
      <InstallBanner />
      {/* `lg:pl-60` offsets content for DesktopNav's fixed 240px (`w-60`)
          rail — the rail doesn't reserve its own layout space since it's
          `fixed`. Overlays/chrome below (PendingChangesIndicator, the
          PlusMenu/QuickAdd sheets, Toast) are deliberately outside this
          wrapper — they already position themselves relative to the full
          viewport, not the content column. */}
      <div className="lg:pl-60">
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
        />
      )}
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
    </>
  )
}

function App() {
  const [authState, setAuthState] = useState<AuthState>('checking')

  useEffect(() => {
    checkSession().then((ok) => setAuthState(ok ? 'authenticated' : 'unauthenticated'))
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
    <div className="min-h-svh bg-neutral-50">
      <RouterProvider>
        <AppShell onUnauthorized={handleUnauthorized} />
      </RouterProvider>
    </div>
  )
}

export default App
