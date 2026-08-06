import { useCallback, useEffect, useState } from 'react'
import { checkSession } from './lib/api'
import { PasscodeGate } from './components/PasscodeGate'
import { RecipeLibrary } from './pages/RecipeLibrary'
import { RecipeDetail } from './pages/RecipeDetail'
import { RouterProvider, useRoute } from './router'

type AuthState = 'checking' | 'authenticated' | 'unauthenticated'

function AppRoutes({ onUnauthorized }: { onUnauthorized: () => void }) {
  const route = useRoute()

  // §7.3: iPad/desktop get a two-pane master/detail layout — the library
  // stays mounted on the left so switching recipes doesn't re-fetch or
  // re-scroll it. Phone (below `lg`) shows one screen at a time instead;
  // a split pane on a phone-width screen would leave neither pane usable.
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

function App() {
  const [authState, setAuthState] = useState<AuthState>('checking')

  useEffect(() => {
    checkSession().then((ok) => setAuthState(ok ? 'authenticated' : 'unauthenticated'))
  }, [])

  const handleUnauthorized = useCallback(() => setAuthState('unauthenticated'), [])

  if (authState === 'checking') {
    return <main className="flex min-h-svh items-center justify-center bg-neutral-50" />
  }

  if (authState === 'unauthenticated') {
    return <PasscodeGate onSuccess={() => setAuthState('authenticated')} />
  }

  return (
    <div className="min-h-svh bg-neutral-50">
      <RouterProvider>
        <AppRoutes onUnauthorized={handleUnauthorized} />
      </RouterProvider>
    </div>
  )
}

export default App
