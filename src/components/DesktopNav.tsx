/**
 * The `>=lg` counterpart to `TabBar.tsx` — a persistent left rail rather
 * than a bottom bar, since a bottom bar reachable by thumb makes no sense
 * once there's no thumb involved and there's a whole vertical edge free.
 * Both surfaces read `TABS`/`activeTab` from `./navItems` so they can
 * never disagree about which tab is lit; see that file's header comment.
 *
 * The rail is `fixed`, so it never scrolls with page content — `App.tsx`
 * offsets everything else by its width (`lg:pl-60`) rather than this
 * component reserving space itself.
 *
 * Settings is pinned to the bottom (`mt-auto`) and rendered with the
 * existing `Link` component (`../router`) rather than `navigate()` +
 * `<button>` like the four tabs above it, matching how every other
 * Settings entry point in the app works. `Link` forwards ordinary anchor
 * attributes through to the underlying `<a>` (see router.tsx's own
 * docblock on `Link`), so `aria-current="page"` lands directly on it here,
 * same as the four `<button>` rows above.
 */
import type { Route } from '../router'
import { Link, navigate } from '../router'
import { IconPlus, IconSettings } from './BlendIcons'
import { TABS, activeTab, type IconComponent } from './navItems'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400'
// Same contrast-checked pair as TabBar: accent-800 on neutral-100 measures
// 5.7:1, neutral-600 on neutral-0 measures 5.26:1. Both clear AA. Kept in
// sync with TabBar.tsx's `Tab` styling by hand — there's no shared
// constant because the two rows differ in every other class (horizontal
// pill vs. full-width row).
const ROW_ACTIVE = 'bg-neutral-100 text-accent-800'
const ROW_INACTIVE = 'text-neutral-600 hover:bg-neutral-50'

// `IconSettings` already exists in BlendIcons.tsx (a dial/gear-style glyph
// drawn to the same 24-viewBox/currentColor/round-cap conventions as
// everything else there) — reused as-is rather than adding a duplicate
// local icon, per the task's "check BlendIcons first" instruction.

export function DesktopNav({
  current,
  groceryCount,
  onPlus,
}: {
  current: Route['name']
  groceryCount?: number | null
  onPlus: () => void
}) {
  // `activeTab()` maps `settings`, `cleanup`, `gaps` to `home` and `staples` to
  // `pantry` so the phone bar (which has no dedicated Settings tab) always shows
  // something lit. The rail DOES have a dedicated Settings row, so that mapping
  // would falsely light Home or Pantry alongside it here — suppressed for all
  // Settings-related routes that belong under Settings.
  const isSettings = current === 'settings' || current === 'cleanup' || current === 'gaps' || current === 'staples'
  const active = isSettings ? undefined : activeTab(current)
  const settingsActive = isSettings

  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col overflow-y-auto border-r border-neutral-300 bg-neutral-0 lg:flex"
      aria-label="Sidebar"
    >
      <div className="px-4 pt-6 pb-2">
        <span className="font-display block text-[20px] font-semibold text-neutral-800">Cooking</span>
      </div>

      <div className="px-4 pt-2 pb-4">
        <button
          type="button"
          onClick={onPlus}
          aria-label="New"
          className={`flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent-700 text-sm font-bold text-white ${FOCUS_RING}`}
        >
          <IconPlus size={18} />
          New
        </button>
      </div>

      <nav aria-label="Primary" className="flex-1 px-3">
        <ul className="flex flex-col gap-1">
          {TABS.map((tab) => (
            <NavRow key={tab.route} label={tab.label} Icon={tab.Icon} active={active === tab.route} onClick={() => navigate(tab.path)} badge={tab.route === 'grocery' ? groceryCount : undefined} />
          ))}
        </ul>
      </nav>

      <div className="mt-auto px-3 pb-6">
        <ul>
          <li>
            <Link
              to="/settings"
              onClick={() => navigate('/settings')}
              aria-current={settingsActive ? 'page' : undefined}
              className={`flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 py-2 text-[14px] font-semibold ${FOCUS_RING} ${
                settingsActive ? ROW_ACTIVE : ROW_INACTIVE
              }`}
            >
              <IconSettings size={22} />
              Settings
            </Link>
          </li>
        </ul>
      </div>
    </aside>
  )
}

function NavRow({
  label,
  Icon,
  active,
  onClick,
  badge,
}: {
  label: string
  Icon: IconComponent
  active: boolean
  onClick: () => void
  badge?: number | null
}) {
  const showBadge = typeof badge === 'number' && badge > 0
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 py-2 text-[14px] font-semibold ${FOCUS_RING} ${
          active ? ROW_ACTIVE : ROW_INACTIVE
        }`}
      >
        <Icon size={22} />
        {label}
        {showBadge && (
          <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-700 px-1 text-[10px] font-extrabold text-white">
            {badge! > 99 ? '99+' : badge}
          </span>
        )}
      </button>
    </li>
  )
}
