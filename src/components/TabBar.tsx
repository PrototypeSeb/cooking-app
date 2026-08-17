/**
 * §7.2 bottom tab bar. Five tabs as of Phase 3 — Pantry joins now that it
 * has a real screen, which is exactly the condition Phase 1 and 2A set
 * when they held it back ("a dead-end tab is worse than no tab").
 * Thumb-first (§7.1 principle 2) — fixed to the bottom third on phone.
 *
 * Left-to-right order is Recipes, Pantry, Home, Plan, Grocery — Home sits
 * dead centre by direct user request, for thumb-reachability: it's the
 * tab reached most often, so it gets the position requiring the least
 * thumb travel on a one-handed phone grip.
 *
 * Pick and Settings are deliberately NOT tabs. Guided pick is a Saturday
 * ritual reached from Home's quick actions, not a destination you live in;
 * giving it permanent real estate would push all five other tabs narrower
 * for something used once a week. Settings is reached from Pantry.
 */
import type { Route } from '../router'
import { navigate } from '../router'

const TABS: Array<{ route: Route['name']; path: string; label: string; icon: string }> = [
  { route: 'library', path: '/recipes', label: 'Recipes', icon: '▤' },
  { route: 'pantry', path: '/pantry', label: 'Pantry', icon: '▣' },
  { route: 'home', path: '/home', label: 'Home', icon: '⌂' },
  { route: 'plan', path: '/plan', label: 'Plan', icon: '▦' },
  { route: 'grocery', path: '/grocery', label: 'Grocery', icon: '☑' },
]

export function TabBar({ current }: { current: Route['name'] }) {
  // Recipe detail is reached from the library — keep the Recipes tab lit
  // rather than showing no active tab at all. Same for the two screens
  // that hang off a tab: Pick belongs to Home, Settings to Pantry.
  const active = current === 'detail' ? 'library' : current === 'pick' ? 'home' : current === 'settings' ? 'pantry' : current

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-neutral-0/95 backdrop-blur-sm lg:hidden"
      // `position: fixed` is measured from the raw viewport, so body's
      // safe-area padding (index.css) never reaches this — it needs its own,
      // for the home-indicator strip every Face ID iPhone reserves along
      // the bottom edge. `pb-2.5` below is the existing pre-notch padding;
      // this is added on top of it, not a replacement.
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-6xl">
        {TABS.map((tab) => (
          <button
            key={tab.route}
            type="button"
            onClick={() => navigate(tab.path)}
            aria-current={active === tab.route ? 'page' : undefined}
            // neutral-600, not -400: -400 on white measures ~2.5:1, under
            // WCAG AA's 4.5:1 — found during the Home-screen critique pass.
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
              active === tab.route ? 'text-accent-600' : 'text-neutral-600'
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
