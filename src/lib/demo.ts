import { idbClear, STORE_CACHE, STORE_OUTBOX, STORE_RECIPE_CACHE } from './offline/idb'

let demoModeEnabled = false
type DemoListener = (enabled: boolean) => void
const listeners = new Set<DemoListener>()

export function isDemoMode(): boolean {
  return demoModeEnabled
}

export function setDemoMode(enabled: boolean): void {
  if (demoModeEnabled === enabled) return
  demoModeEnabled = enabled
  listeners.forEach((cb) => cb(enabled))
}

export function subscribeDemoMode(cb: DemoListener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

const DEMO_STORE_LABELS: Record<string, string> = {
  'Food Lion': 'Main Market',
  GMart: 'Asian Market',
  Aldi: 'Budget Grocer',
  'Compare Foods': 'Latin Market',
  "Sam's Club": 'Warehouse Club',
  Online: 'Online',
  Other: 'Other',
}

/**
 * Maps household-specific regional store keys (enforced by D1's CHECK
 * constraint) to universal, self-explanatory store labels when running on
 * the public demo origin (`cooking-demo.sebastianmoronta.com`). Household
 * production sees its exact real store names unchanged.
 */
export function formatStoreName(store: string | null | undefined): string {
  const raw = store ?? 'Other'
  if (!demoModeEnabled) return raw
  return DEMO_STORE_LABELS[raw] ?? raw
}

type ResetHook = () => void
const resetHooks = new Set<ResetHook>()
export function registerDemoResetHook(fn: ResetHook): () => void {
  resetHooks.add(fn)
  return () => {
    resetHooks.delete(fn)
  }
}

/**
 * Clears all browser-local demo sandbox state (IndexedDB caches + outbox +
 * localStorage cook/pick sessions + in-memory demo caches) and reloads fresh
 * from the read-only Demo D1 database.
 */
export async function resetDemoSandbox(): Promise<void> {
  resetHooks.forEach((fn) => fn())
  await Promise.allSettled([
    idbClear(STORE_CACHE),
    idbClear(STORE_RECIPE_CACHE),
    idbClear(STORE_OUTBOX),
  ])
  try {
    const keysToRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && (k.startsWith('cook-session:') || k.startsWith('cooking-app:'))) {
        keysToRemove.push(k)
      }
    }
    for (const k of keysToRemove) localStorage.removeItem(k)
    sessionStorage.clear()
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
  if (typeof window !== 'undefined') {
    window.location.reload()
  }
}
