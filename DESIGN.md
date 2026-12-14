# Design

<!-- impeccable:design-doc -->

Current direction: **Blend, draft 3** — a calm, high-contrast mobile-first visual system built for grocery aisles and kitchen counters, extended cleanly to desktop via a fixed left navigation rail (`DesktopNav`) and full-width responsive grids.

## World

**Thesis: a pool of meals, not a calendar.** The household cooks what it feels like, in any order; the app holds the active pool of meals, the grocery list they imply, and what's stocked in the fridge/freezer — not a day-by-day schedule.

- **Ground:** cool grey (`--color-neutral-50` `#f3f2f2`), pure white cards (`#ffffff`). No cream anywhere.
- **Two semantic accents with distinct roles:**
  - **Terracotta** = *action / attention / out of stock* (primary buttons, quick-add, grocery count badge, active Pantry `OUT` state, "probably out" markers).
  - **Sage** = *settled / stocked / in plan* (checked-off grocery items, progress bar, active Pantry `HAVE` state, `In plan` badges, active filter pills).
- **Typography:** Author (weights 600/700) carries content (page headings, recipe titles, grocery item names, primary CTA labels); Figtree carries interface chrome (metadata, counts, chips, controls). Both are self-hosted from `public/fonts/` and precached by Workbox so offline cold loads never wait on third-party fonts.
- **Form:** white cards at 22–30px radii, pill buttons, 44px minimum touch targets on every interactive control, and deterministic tinted blob artwork (`RecipeTile` / `RecipeBlob`) when a recipe has no photo.
- **Navigation chrome:**
  - **Phone (`< lg`):** four bottom tabs around a raised terracotta `+` FAB — Home · Grocery · `[+]` · Recipes · Pantry. The `+` opens `PlusMenu`, which owns every create action from any screen.
  - **Desktop (`lg+`):** fixed 240px left rail (`DesktopNav`) with all primary views, Settings, and `+ New`. Content sits in `lg:pl-60`.

### Color Fidelity & WCAG AA Token Splits

Three brand hexes fall below WCAG AA 4.5:1 for normal-size text: white on `#c67139` (3.61:1), white on `#7a8a5e` (3.73:1), and `#7d7979` on ground (3.85:1). Each role splits cleanly:

- Brand hexes stay on non-text fills (artwork, progress bars, status dots, large display numerals) where the 3:1 graphical floor applies.
- Deeper siblings carry text: `accent-700` (`#a85a27`, 5.06:1), `sage-700` (`#67754b`, 4.97:1), and `neutral-600` (`#6f6b6b`, 4.71:1 on ground).
- **Neutral ramp convention:** `neutral-400` and `neutral-500` are near-white border tokens, not text tones. Body and secondary text always starts at `neutral-600`.

## Responsive Layout

- **Phone (`< lg`):** single column, bottom tab bar, bottom-sheet dialogs sized against `visualViewport` so the iOS keyboard never covers active inputs, thumb-first lower-screen layout on `PasscodeGate`.
- **Desktop (`lg+`):**
  - Fixed `w-60` left sidebar (`DesktopNav`).
  - Full-width responsive recipe grid (`lg:grid-cols-3 xl:grid-cols-4`); opening a recipe layers a centered peek dialog over the library rather than permanently squeezing the grid.
  - Pantry renders wrapping category pills and a two-column ingredient grid with `HAVE / OUT` headers over both columns.
  - `PlusMenu` constrains to a centered `lg:max-w-md` modal dialog, and `CookMode` portals directly to `document.body` (`z-50`) so it clears the desktop sidebar cleanly.

## Key Components

- `RecipeTile` / `RecipePlaceholderArt` / `RecipeBlob` — unified photo + fallback artwork with consistent cuisine overlay positioning.
- `BlendIcons` — inline SVG icon and cuisine-flag library with zero runtime icon dependency.
- `PoolBucketList` — shared Dinners / Other Meals / Batch Prep switcher used on both Home and Pick.
- `PlusMenu` / `QuickAdd` — unified create entry point and fast ingredient search for grocery add or mark-out-of-stock.
- `CookMode` & `MeasurementsDrawer` — full-screen step-by-step kitchen guide with Wake Lock, inline timers, audio chimes, and isolated recipe scaling.
- `DemoBanner` — subtle top bar shown only in `DEMO_MODE` with 1-click local sandbox reset.

## Reversed Historical Decisions (Kept for Context)

1. **Self-hosted web fonts over system stack:** precaching ~76 KB of WOFF2 files in `public/fonts/` delivers typography identity with zero third-party network latency in offline grocery aisles.
2. **Deterministic blob placeholders over text-only placeholders:** per-title hashed tint art keeps photo-light grids scannable while remaining deterministic identity rather than random decoration.
