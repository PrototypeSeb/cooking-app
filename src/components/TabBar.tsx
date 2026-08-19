/**
 * §7.2 bottom tab bar. Five tabs — Recipes, Pantry, Home, Pool, Grocery.
 * Thumb-first (§7.1 principle 2), fixed to the bottom third on phone.
 *
 * Left-to-right order puts Home dead centre by direct user request, for
 * thumb-reachability: it's the tab reached most often, so it gets the
 * position requiring the least thumb travel on a one-handed phone grip.
 *
 * Pick and Settings are deliberately NOT tabs. Guided pick is a Saturday
 * ritual reached from Home, not a destination you live in; giving it
 * permanent real estate would push all five other tabs narrower for
 * something used once a week. Settings is reached from Home's header.
 *
 * BLEND CHANGES (2026-08-18):
 *  - "Plan" is now "Pool". The screen behind it no longer has days on it
 *    at all (see Plan.tsx), and calling a bag of undated meals a "plan"
 *    was the exact mental model the redesign set out to break.
 *  - The five text glyphs (▤ ▣ ⌂ ▦ ☑) are gone in favour of real drawn
 *    icons. Those glyphs rendered at the mercy of whatever font resolved
 *    them per-device — three of the five were near-identical filled
 *    squares on iOS, which is no signal at all.
 *  - The active tab is a filled pill rather than a color-only change, so
 *    it survives grayscale and glare.
 *  - The Grocery tab carries the outstanding-item count. It's the one
 *    number worth knowing without opening a screen, and Home showing it
 *    only helped if you were already on Home.
 */
import type { ComponentType } from 'react'
import type { Route } from '../router'
import { navigate } from '../router'
import { IconBook, IconCart, IconHome, IconPantry, IconPool } from './BlendIcons'

type IconComponent = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

const TABS: Array<{ route: Route['name']; path: string; label: string; Icon: IconComponent }> = [
  { route: 'library', path: '/recipes', label: 'Recipes', Icon: IconBook },
  { route: 'pantry', path: '/pantry', label: 'Pantry', Icon: IconPantry },
  { route: 'home', path: '/home', label: 'Home', Icon: IconHome },
  { route: 'plan', path: '/plan', label: 'Pool', Icon: IconPool },
  { route: 'grocery', path: '/grocery', label: 'Grocery', Icon: IconCart },
]

export function TabBar({ current, groceryCount }: { current: Route['name']; groceryCount?: number | null }) {
  // Recipe detail and the add-a-recipe flow are reached from the library —
  // keep Recipes lit rather than showing no active tab at all. Pick belongs
  // to Pool (it's how you fill it). Settings — and the ingredient cleanup
  // queue behind it — moved to Home's header with this redesign, so they
  // light Home rather than Pantry.
  const active =
    current === 'detail' || current === 'add'
      ? 'library'
      : current === 'pick'
        ? 'plan'
        : current === 'settings' || current === 'cleanup'
          ? 'home'
          : current

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-300 bg-neutral-0 lg:hidden"
      // `position: fixed` is measured from the raw viewport, so body's
      // safe-area padding (index.css) never reaches this — it needs its own,
      // for the home-indicator strip every Face ID iPhone reserves along
      // the bottom edge. The `pb-2` below is the pre-notch padding; this is
      // added on top of it, not a replacement.
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-6xl gap-0.5 px-2 pt-2 pb-2">
        {TABS.map((tab) => {
          const on = active === tab.route
          const showBadge = tab.route === 'grocery' && typeof groceryCount === 'number' && groceryCount > 0
          return (
            <button
              key={tab.route}
              type="button"
              onClick={() => navigate(tab.path)}
              aria-current={on ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 text-[10.5px] font-bold ${
                // accent-800 on neutral-100 measures 5.7:1; neutral-600 on
                // neutral-0 measures 5.26:1. Both clear AA, which the old
                // neutral-400 inactive color did not.
                on ? 'bg-neutral-100 text-accent-800' : 'text-neutral-600'
              }`}
            >
              <span className="relative block">
                <tab.Icon size={22} />
                {showBadge && (
                  <span className="absolute -top-1.5 -right-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-700 px-1 text-[10px] font-extrabold text-white">
                    {/* A three-digit count would stretch the badge wider
                        than the icon it sits on; the list has never come
                        close, but "99+" is the honest cap rather than a
                        layout that breaks the first time it does. */}
                    {groceryCount > 99 ? '99+' : groceryCount}
                  </span>
                )}
              </span>
              {tab.label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
