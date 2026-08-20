/**
 * §7.2 bottom navigation: four tabs around a raised centre + button.
 *
 * Left to right: Home · Grocery · [+] · Recipes · Pantry.
 *
 * WHAT CHANGED AND WHY (Blend draft 3):
 *
 *  - The Plan/Pool tab is GONE from the bar. Five tabs plus a create
 *    control is more than a phone's bottom edge can carry legibly, and the
 *    pool is not somewhere you go — it's something you review after
 *    picking. It's reached from Home's "Manage" and from the pick flow,
 *    both of which land you there with intent. The `plan` route still
 *    lights Home, so the bar never shows nothing selected.
 *  - The centre + is a raised 58px terracotta FAB, overlapping the bar's
 *    top edge by 16px. It opens the "New…" sheet (PlusMenu) rather than
 *    navigating — every create action in the app now lives behind it, from
 *    any screen.
 *  - The five text glyphs (▤ ▣ ⌂ ▦ ☑) that predate this redesign are gone
 *    in favour of real drawn icons; three of the five rendered as
 *    near-identical filled squares on iOS, which is no signal at all.
 *  - The active tab is a filled pill rather than a colour-only change, so
 *    it survives greyscale and glare.
 *  - Grocery carries the outstanding-item count — the one number worth
 *    knowing without opening a screen.
 */
import type { ComponentType } from 'react'
import type { Route } from '../router'
import { navigate } from '../router'
import { IconBook, IconCart, IconHome, IconPantry, IconPlus } from './BlendIcons'

type IconComponent = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

const TABS: Array<{ route: Route['name']; path: string; label: string; Icon: IconComponent }> = [
  { route: 'home', path: '/home', label: 'Home', Icon: IconHome },
  { route: 'grocery', path: '/grocery', label: 'Grocery', Icon: IconCart },
  { route: 'library', path: '/recipes', label: 'Recipes', Icon: IconBook },
  { route: 'pantry', path: '/pantry', label: 'Pantry', Icon: IconPantry },
]

/** Which tab lights up for routes that aren't themselves tabs. Recipe
 * detail and the add-recipe flow belong to the library; the pool, the pick
 * flow, settings and the cleanup queue all hang off Home. */
function activeTab(current: Route['name']): Route['name'] {
  if (current === 'detail' || current === 'edit' || current === 'add') return 'library'
  if (current === 'plan' || current === 'pick' || current === 'settings' || current === 'cleanup') return 'home'
  return current
}

export function TabBar({
  current,
  groceryCount,
  onPlus,
}: {
  current: Route['name']
  groceryCount?: number | null
  onPlus: () => void
}) {
  const active = activeTab(current)

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-300 bg-neutral-0 lg:hidden"
      // `position: fixed` is measured from the raw viewport, so body's
      // safe-area padding (index.css) never reaches this — it needs its own,
      // for the home-indicator strip every Face ID iPhone reserves along
      // the bottom edge.
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)' }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-0.5 px-2 pt-1">
        {TABS.slice(0, 2).map((tab) => (
          <Tab key={tab.route} tab={tab} active={active === tab.route} groceryCount={groceryCount} />
        ))}

        {/* Raised above the bar's own top edge. `-mt-8` lifts it; the
            `shadow` is what keeps it reading as floating rather than as a
            hole punched in the bar. */}
        <button
          type="button"
          onClick={onPlus}
          aria-label="New — plan a meal, add an item, mark something out, add a recipe"
          className="-mt-8 mx-1 flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full bg-accent-700 text-white shadow-lg shadow-neutral-900/25 focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <IconPlus size={28} />
        </button>

        {TABS.slice(2).map((tab) => (
          <Tab key={tab.route} tab={tab} active={active === tab.route} groceryCount={groceryCount} />
        ))}
      </div>
    </nav>
  )
}

function Tab({
  tab,
  active,
  groceryCount,
}: {
  tab: (typeof TABS)[number]
  active: boolean
  groceryCount?: number | null
}) {
  const showBadge = tab.route === 'grocery' && typeof groceryCount === 'number' && groceryCount > 0
  return (
    <button
      type="button"
      onClick={() => navigate(tab.path)}
      aria-current={active ? 'page' : undefined}
      className={`flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 text-[10.5px] font-bold ${
        // accent-800 on neutral-100 measures 5.7:1; neutral-600 on
        // neutral-0 measures 5.26:1. Both clear AA.
        active ? 'bg-neutral-100 text-accent-800' : 'text-neutral-600'
      }`}
    >
      <span className="relative block">
        <tab.Icon size={22} />
        {showBadge && (
          <span className="absolute -top-1.5 -right-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-700 px-1 text-[10px] font-extrabold text-white">
            {/* A three-digit count would stretch the badge wider than the
                icon it sits on; the list has never come close, but "99+"
                is the honest cap rather than a layout that breaks the first
                time it does. */}
            {groceryCount! > 99 ? '99+' : groceryCount}
          </span>
        )}
      </span>
      {tab.label}
    </button>
  )
}
