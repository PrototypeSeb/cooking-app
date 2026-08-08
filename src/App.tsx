import { useCallback, useEffect, useState } from 'react'
import { checkSession, subscribeUnauthorized } from './lib/api'
import { PasscodeGate } from './components/PasscodeGate'
import { TabBar } from './components/TabBar'
import { InstallBanner } from './components/InstallBanner'
import { PendingChangesIndicator } from './components/PendingChangesIndicator'
import { ErrorBoundary } from './components/ErrorBoundary'
import { RecipeLibrary } from './pages/RecipeLibrary'
import { RecipeDetail } from './pages/RecipeDetail'
import { Home } from './pages/Home'
import { Plan } from './pages/Plan'
import { Grocery } from './pages/Grocery'
import { Pick } from './pages/Pick'
import { Pantry } from './pages/Pantry'
import { Settings } from './pages/Settings'
import { AddRecipe } from './pages/AddRecipe'
import { RouterProvider, useRoute } from './router'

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
        <div className={`lg:h-svh lg:w-[420px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-neutral-200 ${route.name === 'detail' ? 'hidden lg:block' : ''}`}>
          <RecipeLibrary onUnauthorized={onUnauthorized} />
        </div>
        <div className="lg:h-svh lg:flex-1 lg:overflow-y-auto">
          {route.name === 'detail' ? (
            <RecipeDetail slug={route.slug} onUnauthorized={onUnauthorized} />
          ) : (
            <div className="hidden items-center justify-center text-sm text-neutral-400 lg:flex lg:h-full">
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
  return <Home onUnauthorized={onUnauthorized} />
}

function AppShell({ onUnauthorized }: { onUnauthorized: () => void }) {
  const route = useRoute()
  // Keyed so switching screens always mounts a fresh boundary — a crash on
  // one screen shouldn't follow you to the next, and shouldn't take the
  // chrome (InstallBanner/indicator/TabBar) down with it either, which is
  // exactly what happened with no boundary at all (see ErrorBoundary.tsx).
  const routeKey = route.name === 'detail' ? `detail:${route.slug}` : route.name
  return (
    <>
      <InstallBanner />
      <ErrorBoundary key={routeKey}>
        <AppRoutes onUnauthorized={onUnauthorized} />
      </ErrorBoundary>
      <PendingChangesIndicator />
      <TabBar current={route.name} />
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
