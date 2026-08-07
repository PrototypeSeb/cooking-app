/**
 * §7.2 bottom tab bar — lands now that Plan and Grocery have real screens
 * to point at. Four tabs, not the PRD's five: Pantry stays off the bar
 * until it has a real screen (Phase 3), matching Phase 1's own call that
 * a dead-end tab is worse than no tab (see docs/PROGRESS.md).
 * Thumb-first (§7.1 principle 2) — fixed to the bottom third on phone.
 */
import type { Route } from '../router'
import { navigate } from '../router'

const TABS: Array<{ route: Route['name']; path: string; label: string; icon: string }> = [
  { route: 'home', path: '/home', label: 'Home', icon: '⌂' },
  { route: 'library', path: '/recipes', label: 'Recipes', icon: '▤' },
  { route: 'plan', path: '/plan', label: 'Plan', icon: '▦' },
  { route: 'grocery', path: '/grocery', label: 'Grocery', icon: '☑' },
]

export function TabBar({ current }: { current: Route['name'] }) {
  // Recipe detail is reached from the library — keep the Recipes tab lit
  // rather than showing no active tab at all.
  const active = current === 'detail' ? 'library' : current

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-neutral-0/95 backdrop-blur-sm lg:hidden"
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-6xl">
        {TABS.map((tab) => (
          <button
            key={tab.route}
            type="button"
            onClick={() => navigate(tab.path)}
            aria-current={active === tab.route ? 'page' : undefined}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
              active === tab.route ? 'text-accent-600' : 'text-neutral-400'
            }`}
          >
            <span className="text-lg leading-none" aria-hidden>
              {tab.icon}
            </span>
            {tab.label}
          </button>
        ))}
      </div>
    </nav>
  )
}
