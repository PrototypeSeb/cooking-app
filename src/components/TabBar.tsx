/**
 * §7.2 bottom navigation: four tabs around a raised centre + button.
 *
 * Left to right: Home · Grocery · [+] · Recipes · Pantry.
 *
 * This is the `<lg` surface only — `hidden` above `lg` via the `lg:hidden`
 * class below. The `>=lg` counterpart is `DesktopNav.tsx` (a persistent
 * left rail); both read their tab list and active-route logic from
 * `./navItems` so the two can never disagree about which tab is lit.
 *
 * WHAT CHANGED AND WHY (Blend draft 3):
 *
 *  - The Plan/Pool tab is GONE from the bar. Five tabs plus a create
 *    control is more than a phone's bottom edge can carry legibly, and the
 *    pool is not somewhere you go — it's something you review after
 *    picking. It's reached from Home's "Manage" and from the pick flow,
 *    both of which land you there with intent. The `plan` route still
 *    lights Home, so the bar never shows nothing selected.
 *  - The centre + opens the "New…" sheet (PlusMenu) rather than navigating —
 *    every create action in the app now lives behind it, from any screen.
 *    Session 9: it used to be a raised 58px terracotta FAB overlapping the
 *    bar's top edge by 16px; direct user feedback ("no longer looks good,
 *    overflowing over the bottom rail") flattened it to a fifth equal item
 *    in the row — a bare orange `IconPlus`, no circle, no overlap. See the
 *    `onPlus` button below for why it still clears the 44px tap-target
 *    floor without the fixed box that used to guarantee it.
 *  - The five text glyphs (▤ ▣ ⌂ ▦ ☑) that predate this redesign are gone
 *    in favour of real drawn icons; three of the five rendered as
 *    near-identical filled squares on iOS, which is no signal at all.
 *  - The active tab is a filled pill rather than a colour-only change, so
 *    it survives greyscale and glare.
 *  - Grocery carries the outstanding-item count — the one number worth
 *    knowing without opening a screen.
 */
import type { Route } from '../router'
import { navigate } from '../router'
import { IconPlus } from './BlendIcons'
import { TABS, activeTab } from './navItems'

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
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-300 bg-neutral-0 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-24 after:bg-neutral-0 after:content-[''] lg:hidden"
      // `position: fixed` is measured from the raw viewport, so body's
      // safe-area padding (index.css) never reaches this — it needs its own,
      // for the home-indicator strip every Face ID iPhone reserves along
      // the bottom edge. Do NOT add `will-change: transform` or
      // `translate3d(0, 0, 0)` here: on iOS WebKit, promoting a bottom-0
      // fixed bar to its own compositor layer detaches it from dynamic
      // viewport updates during downward scrolling, leaving the bar floating
      // above the bottom edge over page content. The `after:` skirt covers
      // rubber-band overscroll below the bottom edge so page content never
      // peeks underneath.
      style={{
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)',
      }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-0.5 px-2 pt-1">
        {TABS.slice(0, 2).map((tab) => (
          <Tab key={tab.route} tab={tab} active={active === tab.route} groceryCount={groceryCount} />
        ))}

        {/* Session 9: no longer a raised terracotta FAB overlapping the
            bar's top edge — direct user feedback that it "no longer looks
            good." It's now a fifth equal item in the row: same
            `flex-1`/`rounded-[20px]`/`py-2` box as a `Tab`, just an
            aria-hidden `IconPlus` with no label underneath (it opens a
            sheet, not a route, so there's no destination to name in a
            caption the way "Home"/"Grocery" name one). The outer row's own
            `items-center` (see the `<div>` above) is what keeps it visually
            centered against its shorter siblings without needing a fixed
            height here. `min-h-11` guarantees the ≥44px tap target the FAB
            used to get for free from its fixed 58px box. */}
        <button
          type="button"
          onClick={onPlus}
          aria-label="New — plan a meal, add an item, mark something out, add a recipe"
          className="flex min-h-11 flex-1 items-center justify-center rounded-[20px] py-2 text-accent-700 focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          {/* Sized against a whole Tab, not against a Tab's icon. A Tab is
              22px of glyph + 4px gap + ~13px of label ≈ 39px of content,
              and the + carries no label of its own — matched at 22px it
              read as the smallest thing in the row rather than the one that
              opens every create action in the app. 40px makes it the
              row's visual anchor while `py-2` on the flex parent keeps its
              box the same height as its siblings, so the bar does not grow.

              `strokeWidth` drops from the icon set's default 3 to 2.4:
              stroke weight is absolute, so holding it constant while nearly
              doubling the glyph would render a noticeably heavier cross
              than the four icons beside it. */}
          <IconPlus size={40} strokeWidth={2.4} />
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
