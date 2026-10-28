/**
 * The Blend canvas's icon set, transcribed path-for-path.
 *
 * Two decisions worth stating, because both were arrived at rather than
 * assumed:
 *
 * 1. Inline SVG, not an icon dependency. CLAUDE.md's working agreement is
 *    "ask before adding a dependency," and this is ~15 glyphs drawn on one
 *    24-unit grid at one stroke weight — a package would be more bytes and
 *    more indirection than the thing it replaces. It also keeps the exact
 *    canvas geometry (the 2.75 stroke, the open-ended pot/book shapes)
 *    rather than approximating it with someone else's set.
 *
 * 2. Every glyph is `aria-hidden` and carries no title. Blend puts icons
 *    on buttons that either have visible text beside them or an explicit
 *    `aria-label` at the call site; a second accessible name inside the
 *    SVG would make screen readers announce the control twice. Call sites
 *    are responsible for the label — that is the contract here.
 *
 * `size` defaults to 20 and `strokeWidth` to 2.75, which is the canvas's
 * own default; the handful of places it uses a heavier 3–3.4 (plus signs,
 * checkmarks, close crosses — the glyphs that read as too thin against a
 * saturated fill at small sizes) pass it explicitly.
 *
 * `IconFlag`, `IconCutlery`, and `IconClock` are the one exception to
 * "canvas set" above: the canvas has no flag, cutlery, or clock glyph, so
 * these three are transcribed path-for-path from Hugeicons' free set
 * (`Flag02Icon`, `Restaurant02Icon`, `Clock01Icon` in
 * `@hugeicons/core-free-icons`) instead, under the same inline-SVG rule as
 * everything else — no package added. Hugeicons draws at 1.5 stroke on the
 * same 24 grid; the canvas set is 2.75, and 1.5 next to 2.75 reads as a
 * different family, so these three default to `strokeWidth={2}` instead —
 * heavy enough to sit with the canvas set without closing up
 * `Restaurant02`'s crossed-fork-and-knife detail at 18px.
 *
 * `IconFlag` is not an unmodified transcription like the other two, though:
 * the user wanted a glyph that reads as a national flag, and Hugeicons'
 * free set has no pole-less flag (flag-01/02/03, flag-triangle-*,
 * racing-flag, and programming-flag all carry a staff). So `Flag02Icon`'s
 * pole path (`M4 7L4 21`) is deliberately deleted rather than kept for
 * fidelity to the source glyph — don't restore it. The remaining
 * waving-cloth path was drawn hugging the top-left of the 24-unit box
 * (sharing that corner with the now-gone pole), so with the pole gone it's
 * wrapped in `translate(0 3)` to re-centre what's left in the box —
 * verified against the path's own bbox (x 4→20, y 3→15: already centred
 * horizontally, `+3` on y lands its centre exactly on 12).
 */

import type { ReactNode } from 'react'

export interface IconProps {
  size?: number
  strokeWidth?: number
  className?: string
}

function Svg({ size = 20, strokeWidth = 2.75, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function IconSettings(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v2M12 19.5v2M4.7 4.7l1.5 1.5M17.8 17.8l1.5 1.5M2.5 12h2M19.5 12h2M4.7 19.3l1.5-1.5M17.8 6.2l1.5-1.5" />
    </Svg>
  )
}

export function IconSparkle(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6.2 6.2l2 2M15.8 15.8l2 2M17.8 6.2l-2 2M8.2 15.8l-2 2" />
    </Svg>
  )
}

export function IconPlus(props: IconProps) {
  return (
    <Svg strokeWidth={3} {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  )
}

export function IconClose(props: IconProps) {
  return (
    <Svg strokeWidth={3} {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  )
}

export function IconCheck(props: IconProps) {
  return (
    <Svg strokeWidth={3} {...props}>
      <path d="M4 12.5 9 17.5 20 6.5" />
    </Svg>
  )
}

export function IconArrowRight(props: IconProps) {
  return (
    <Svg strokeWidth={3} {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  )
}

export function IconArrowLeft(props: IconProps) {
  return (
    <Svg strokeWidth={3} {...props}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </Svg>
  )
}

export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 12a8 8 0 0 1 13.7-5.7L20 8M20 12a8 8 0 0 1-13.7 5.7L4 16M20 4.5v4h-4M4 19.5v-4h4" />
    </Svg>
  )
}

export function IconStore(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 9l2-5h13l2 5M4.5 9h15v11h-15zM9.5 20v-6h5v6" />
    </Svg>
  )
}

export function IconRows(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </Svg>
  )
}

export function IconGrid(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2.5" />
    </Svg>
  )
}

export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="M16.5 16.5 21 21" />
    </Svg>
  )
}

export function IconFilter(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 6.5h17M6.5 12h11M10 17.5h4" />
    </Svg>
  )
}

export function IconSort(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 3v11M4.5 3 2 5.5M4.5 3 7 5.5M11.5 21V10M11.5 21 9 18.5M11.5 21 14 18.5" />
      <path d="M17 6.5h5M17 12h5M17 17.5h5" />
    </Svg>
  )
}

export function IconCart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 4.5h2l2.4 11h11L21 7.5H6" />
      <circle cx="9" cy="19" r="1.7" />
      <circle cx="18" cy="19" r="1.7" />
    </Svg>
  )
}

export function IconBook(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 5.5h6.5v14H4zM13.5 5.5H20v14h-6.5" />
    </Svg>
  )
}

export function IconPantry(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 6.5h15v4h-15zM6 10.5h12v9H6zM10.5 14.5h3" />
    </Svg>
  )
}

export function IconHome(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 11 12 4.5l8.5 6.5v8.5h-17z" />
      <path d="M10 19.5V14h4v5.5" />
    </Svg>
  )
}

/** The pool: three loose circles rather than a grid or a calendar page.
 * The whole point of the redesign is that this tab is a bag of meals with
 * no days attached, so its icon must not read as a schedule. */
export function IconPool(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="9" r="3.5" />
      <circle cx="16.5" cy="14.5" r="3.5" />
      <circle cx="7" cy="17" r="2.5" />
    </Svg>
  )
}

export function IconCircle(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8" />
    </Svg>
  )
}

// Hugeicons' free set, not the canvas — see the file docblock. strokeWidth
// defaults to 2 rather than the canvas's 2.75 so the lighter Hugeicons
// linework doesn't read as a mismatched family.
export function IconFlag({ strokeWidth = 2, ...props }: IconProps) {
  return (
    <Svg strokeWidth={strokeWidth} {...props}>
      <g transform="translate(0 3)">
        <path d="M11.7576 3.90865C8.45236 2.22497 5.85125 3.21144 4.55426 4.2192C4.32048 4.40085 4.20358 4.49167 4.10179 4.69967C4 4.90767 4 5.10138 4 5.4888V14.7319C4.9697 13.6342 7.87879 11.9328 11.7576 13.9086C15.224 15.6744 18.1741 14.9424 19.5697 14.1795C19.7633 14.0737 19.8601 14.0207 19.9301 13.9028C20 13.7849 20 13.6569 20 13.4009V5.87389C20 5.04538 20 4.63113 19.8027 4.48106C19.6053 4.33099 19.1436 4.459 18.2202 4.71504C16.64 5.15319 14.3423 5.22532 11.7576 3.90865Z" />
      </g>
    </Svg>
  )
}

// Hugeicons' free set, not the canvas — see the file docblock. strokeWidth
// defaults to 2 rather than the canvas's 2.75 so the crossed fork-and-knife
// detail doesn't close up at 18px.
export function IconCutlery({ strokeWidth = 2, ...props }: IconProps) {
  return (
    <Svg strokeWidth={strokeWidth} {...props}>
      <path d="M4 21.001L7.00071 18" />
      <path d="M15 10.001L14 11.001" />
      <path d="M17.9999 3.00098L14.9999 6.00098C14.4547 6.54623 14.1821 6.81885 14.0363 7.11295C13.759 7.6725 13.759 8.32945 14.0363 8.88901C14.1821 9.1831 14.4547 9.45573 14.9999 10.001C15.5452 10.5462 15.8178 10.8189 16.1119 10.9646C16.6715 11.2419 17.3284 11.2419 17.888 10.9646C18.1821 10.8189 18.4547 10.5462 18.9999 10.001L21.9999 7.00098" />
      <path d="M20 5L17 8" />
      <path d="M20 21L12 13M12 13L2 3C2 6.84174 3.52612 10.5261 6.24264 13.2426L9 16L12 13Z" />
    </Svg>
  )
}

// Hugeicons' free set, not the canvas — see the file docblock. strokeWidth
// defaults to 2 rather than the canvas's 2.75 so the lighter Hugeicons
// linework doesn't read as a mismatched family.
export function IconClock({ strokeWidth = 2, ...props }: IconProps) {
  return (
    <Svg strokeWidth={strokeWidth} {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8V12L14 14" />
    </Svg>
  )
}


export interface FlagProps {
  size?: number
  className?: string
}

function CategorySvg({ size = 20, strokeWidth = 2, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function IconCategoryBakery(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="m4.6 13.1 5-5a2.1 2.1 0 0 1 3 0l5.5 5.5a2.1 2.1 0 0 1 0 3l-5 5" />
      <path d="m14.5 10.6 2-2a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3l-2 2" />
      <path d="m8.5 16.6-2 2a2.1 2.1 0 0 1-3 0l-.5-.5a2.1 2.1 0 0 1 0-3l2-2" />
      <path d="m7.1 8.5 2.5-2.5a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L10.6 12" />
      <path d="m13.4 17-2.5 2.5a2.1 2.1 0 0 1-3 0l-.5-.5a2.1 2.1 0 0 1 0-3l2.5-2.5" />
    </CategorySvg>
  )
}

export function IconCategoryBeverage(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="m6 8 1.75 12.28A2 2 0 0 0 9.74 22h4.52a2 2 0 0 0 1.99-1.72L18 8" />
      <path d="M5 8h14" />
      <path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0" />
      <path d="m12 8 1-6h2" />
    </CategorySvg>
  )
}

export function IconCategoryDairy(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M8 2h8" />
      <path d="M9 2v2.78a2 2 0 0 1-.29.98L7.3 8.32A2 2 0 0 0 7 9.3v10.7a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V9.3a2 2 0 0 0-.3-.98l-1.41-2.56A2 2 0 0 1 15 4.78V2" />
      <path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0" />
    </CategorySvg>
  )
}

export function IconCategoryFlavors(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
      <path d="M5 3v4" />
      <path d="M19 17v4" />
      <path d="M3 5h4" />
      <path d="M17 19h4" />
    </CategorySvg>
  )
}

export function IconCategoryFruit(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M12 20.94c1.5 0 2.75 1.06 4 1.06 3 0 6-8 6-12.22A4.91 4.91 0 0 0 17 5c-2.22 0-4 1.44-5 2-1-.56-2.78-2-5-2a4.9 4.9 0 0 0-5 4.78C2 14 5 22 8 22c1.25 0 2.5-1.06 4-1.06Z" />
      <path d="M10 2c1 .5 2 2 2 5" />
    </CategorySvg>
  )
}

export function IconCategoryProtein(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <circle cx="12.5" cy="8.5" r="2.5" />
      <path d="M12.5 2a6.5 6.5 0 0 0-6.22 4.6c-1.1 3.13-.78 3.9-3.18 6.08A3 3 0 0 0 5 18c4 0 8.4-1.8 11.4-4.3A6.5 6.5 0 0 0 12.5 2Z" />
      <path d="m18.5 6 2.19 4.5a6.48 6.48 0 0 1 .31 2 6.49 6.49 0 0 1-2.6 5.2C15.4 20.2 11 22 7 22a3 3 0 0 1-2.68-1.66L2.4 16.5" />
    </CategorySvg>
  )
}

export function IconCategorySnack(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5" />
      <path d="M8.5 8.5v.01" />
      <path d="M16 15.5v.01" />
      <path d="M12 12v.01" />
      <path d="M11 17v.01" />
      <path d="M7 14v.01" />
    </CategorySvg>
  )
}

export function IconCategorySpices(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </CategorySvg>
  )
}

export function IconCategoryStarch(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M2 22 16 8" />
      <path d="M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z" />
      <path d="M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z" />
      <path d="M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z" />
      <path d="M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4Z" />
      <path d="M11.47 17.47 13 19l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L5 19l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z" />
      <path d="M15.47 13.47 17 15l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L9 15l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z" />
      <path d="M19.47 9.47 21 11l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L13 11l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z" />
    </CategorySvg>
  )
}

export function IconCategoryStore(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="m7.5 4.27 9 5.15" />
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </CategorySvg>
  )
}

export function IconCategoryVegetable(props: IconProps) {
  return (
    <CategorySvg {...props}>
      <path d="M2.27 21.7s9.87-3.5 12.73-6.36a4.5 4.5 0 0 0-6.36-6.37C5.77 11.84 2.27 21.7 2.27 21.7z" />
      <path d="M22 2s-3.5 1.5-6 4" />
      <path d="M18 6s1.5-2.5 4-4" />
      <path d="M16 2s-1.5 2.5-4 4" />
    </CategorySvg>
  )
}

export function getCategoryIcon(name: string, props?: IconProps): ReactNode {
  const norm = (name || '').trim().toLowerCase()
  if (norm.includes('bakery') || norm.includes('bread') || norm.includes('baked')) {
    return <IconCategoryBakery {...props} />
  }
  if (norm.includes('beverage') || norm.includes('drink') || norm.includes('coffee') || norm.includes('soda')) {
    return <IconCategoryBeverage {...props} />
  }
  if (norm.includes('dairy') || norm.includes('cheese') || norm.includes('milk')) {
    return <IconCategoryDairy {...props} />
  }
  if (
    norm.includes('flavor') ||
    norm.includes('condiment') ||
    norm.includes('sauce') ||
    norm.includes('oil') ||
    norm.includes('fat')
  ) {
    return <IconCategoryFlavors {...props} />
  }
  if (norm.includes('fruit')) {
    return <IconCategoryFruit {...props} />
  }
  if (
    norm.includes('protein') ||
    norm.includes('meat') ||
    norm.includes('beef') ||
    norm.includes('poultry') ||
    norm.includes('pork') ||
    norm.includes('seafood') ||
    norm.includes('fish') ||
    norm.includes('legume') ||
    norm.includes('egg')
  ) {
    return <IconCategoryProtein {...props} />
  }
  if (norm.includes('snack') || norm.includes('cookie')) {
    return <IconCategorySnack {...props} />
  }
  if (norm.includes('spice') || norm.includes('seasoning') || norm.includes('sweetener') || norm.includes('leavener')) {
    return <IconCategorySpices {...props} />
  }
  if (norm.includes('starch') || norm.includes('grain') || norm.includes('pasta') || norm.includes('rice')) {
    return <IconCategoryStarch {...props} />
  }
  if (norm.includes('store') || norm.includes('prepared') || norm.includes('frozen') || norm.includes('canned')) {
    return <IconCategoryStore {...props} />
  }
  if (norm.includes('vegetable') || norm.includes('produce') || norm.includes('veggie')) {
    return <IconCategoryVegetable {...props} />
  }
  return <IconCategoryStore {...props} />
}

function FlagSvg({ size = 18, className, children }: FlagProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      className={`inline-block shrink-0 rounded-full ${className ?? ''}`}
      style={{ borderRadius: '50%', overflow: 'hidden' }}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function FlagAmerican(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M256 0h256v64l-32 32 32 32v64l-32 32 32 32v64l-32 32 32 32v64l-32 32 32 32v64l-256 32L0 448v-64l32-32-32-32v-64z" />
      <path fill="#d80027" d="M224 64h288v64H224Zm0 128h288v64H256ZM0 320h512v64H0Zm0 128h512v64H0ZM224 0h288v64H224ZM0 192h256v64l-32 32 32 32H0zM0 64h256v64H0Z" />
      <path fill="#0052b4" d="M0 0h256v256H0Z" />
      <path fill="#eee" d="m187 243 5-15 5 15h-10zm-62 0 5-15 5 15h-10zm-63 0 5-15 5 15H62zm156-48 5-15 5 15h-10zm-62 0 5-15 5 15h-10zm-63 0 5-15 5 15H93zm-62 0 5-15 5 15H31zm156-49 5-15 5 15h-10zm-62 0 5-15 5 15h-10zm-63 0 5-15 5 15H62zm156-48 5-15 5 15h-10zm-62 0 5-15 5 15h-10zm-63 0 5-15 5 15H93zm-62 0 5-15 5 15H31zm156-49 5-15 5 15h-10zm-62 0 5-15 5 15h-10zm-63 0 5-15 5 15H62Z" />
    </FlagSvg>
  )
}

export function FlagItalian(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M167 0h178l25.9 252.3L345 512H167l-29.8-253.4z" />
      <path fill="#6da544" d="M0 0h167v512H0z" />
      <path fill="#d80027" d="M345 0h167v512H345z" />
    </FlagSvg>
  )
}

export function FlagMexican(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M144 0h223l33 256-33 256H144l-32-256z" />
      <path fill="#d80027" d="M368 0h144v512H368z" />
      <path fill="#751a46" d="M256 174c22 11 12 33 11 34l-2-4c-4-15-13-33-31-18v11q10 1 11 11-11 12-2 33c-3 0-11-11-2-22l-11-11c0-11 14-23 24-34" />
      <path fill="#6da544" d="M0 0h144v512H0zm234 327q22 11 44 0c0 11-11 22-22 22s-22-11-22-22" />
      <path fill="#a67c52" d="M234 207c11 0 0 11-11 22 11-11 11-22 11-22m44 0c0 11-11 22-11 22 11-11 11-22 11-22" />
      <path fill="#496e2d" d="m201 305 11 11c-11 11-22 0-22 0q0-11 11-11m110 0q11 0 11 11c0 0-11 11-22 0z" />
      <path fill="#ffda44" d="m256 207 4 7 8 2-6 6 1 8-7-4-7 4 1-8-6-6 8-2zm-33 98 11 11-11 11-11-11zm66 0 11 11-11 11-11-11z" />
    </FlagSvg>
  )
}

export function FlagChinese(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#d80027" d="M0 0h512v512H0z" />
      <path fill="#ffda44" d="m140.1 155.8 22.1 68h71.5l-57.8 42.1 22.1 68-57.9-42-57.9 42 22.2-68-57.9-42.1H118zm163.4 240.7-16.9-20.8-25 9.7 14.5-22.5-16.9-20.9 26.6 3.6 14.5-22.4 2 26.8 26.6 3.6-23.4 13.2zm59.2-80.1-26.6-4.2-15 22.2-1.4-26.8-26.6-4.2 23.8-12.6-1.5-26.8 17.3 20.6 23.7-12.6-14.8 22.3zm12.3-99.3-26.6 4-2.4-26.7-14.5 22.5-26.6 4 21.6 16-2.4 26.7 17.5-20.4 21.6 16-1.4-26.8zm-57.7-86-17.7 20.3 1.9 26.8-21.9-15.6-17.7 20.3 2-26.8-21.8-15.7 26.6-4.5 2-26.7 14.3 22.6z" />
    </FlagSvg>
  )
}

export function FlagJapanese(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M0 0h512v512H0z" />
      <circle cx="256" cy="256" r="111.3" fill="#d80027" />
    </FlagSvg>
  )
}

export function FlagDominican(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#d80027" d="M35.5 256h444l32.5-66.8V0H322.8L256 31.8v444.6L189.2 512H0V322.8z" />
      <path fill="#0052b4" d="M479.5 256h-444L0 189.2V0h189.2L256 31.8v444.6l66.8 35.6H512V322.8z" />
      <path fill="#eee" d="M189.2 0v189.2H0v133.6h189.2V512h133.6V322.8H512V189.2H322.8V0z" />
      <path fill="#6da544" d="M222.6 222.6h66.8v66.8h-66.8z" />
      <path fill="#d80027" d="M239.3 239.3h33.4v33.4h-33.4z" />
      <path fill="#0052b4" d="M245 245h22v22h-22z" />
    </FlagSvg>
  )
}

export function FlagCuban(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#0052b4" d="M0 0h512v102.4L483.8 151l28.2 53.8v102.4l-30.5 50.7 30.5 51.7V512H0l39.8-257z" />
      <path fill="#ff9811" d="M0 44.5v423V256z" />
      <path fill="#eee" d="M27.2 102.4v102.4H512V102.4H27.2zm0 204.8v102.4H512V307.2H27.2z" />
      <path fill="#d80027" d="M0 0v512l256-256z" />
      <path fill="#eee" d="m85.3 174.9 14.8 45.4h47.8l-38.6 28.1 14.7 45.4-38.7-28.1-38.6 28.1 14.7-45.4-38.7-28.1H70.6z" />
    </FlagSvg>
  )
}

export function FlagFrench(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M167 0h178l25.9 252.3L345 512H167l-29.8-253.4z" />
      <path fill="#0052b4" d="M0 0h167v512H0z" />
      <path fill="#d80027" d="M345 0h167v512H345z" />
    </FlagSvg>
  )
}

export function FlagSpanish(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#ffda44" d="m0 128 256-32 256 32v256l-256 32L0 384Z" />
      <path fill="#d80027" d="M0 0h512v128H0Zm0 384h512v128H0Zm164-168h48v60a24 24 0 0 1-48 0Z" />
      <path fill="#eee" d="M196 168q-11 1-15 11l-5-1q-15 1-16 16c-1 15 7 16 16 16q11 0 15-11a16 16 0 0 0 17-4 16 16 0 0 0 17 4 16 16 0 1 0 17-21q-1-15-16-16l-5 1q-4-10-15-11c-9-1-18 6-25 12" />
      <circle cx="188" cy="244" r="14" fill="#ffda44" />
      <circle cx="188" cy="244" r="7" fill="#0052b4" />
    </FlagSvg>
  )
}

export function FlagGreek(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#0052b4" d="M0 0h99l29 32 28-32h356v57l-32 28 32 29v57l-32 28 32 29v57l-32 28 32 28v57l-32 29 32 28v57H0v-57l32-28-32-29v-56l32-29-32-28V171l32-29-32-28Z" />
      <path fill="#eee" d="M99 0v114H0v57h99v114h57V171h99v-57h-99V0zm156 57h257v57H255zm0 114h257v57H255zM0 285h512v56H0zm0 113h512v57H0z" />
    </FlagSvg>
  )
}

export function FlagIndian(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="m0 160 256-32 256 32v192l-256 32L0 352z" />
      <path fill="#ff9811" d="M0 0h512v160H0Z" />
      <path fill="#6da544" d="M0 352h512v160H0Z" />
      <circle cx="256" cy="256" r="72" fill="#0052b4" />
      <circle cx="256" cy="256" r="56" fill="#eee" />
      <circle cx="256" cy="256" r="16" fill="#0052b4" />
      <path stroke="#0052b4" strokeWidth={5} d="m256 200v112m-56-56h112m-96-39 79 79m0-79-79 79m-22-21 84 48m0-48-84 48m21-69 48 84m0-84-48 84" />
    </FlagSvg>
  )
}

export function FlagThai(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#d80027" d="M0 0h512v89l-79.2 163.7L512 423v89H0v-89l82.7-169.6L0 89z" />
      <path fill="#eee" d="M0 89h512v78l-42.6 91.2L512 345v78H0v-78l40-92.5L0 167z" />
      <path fill="#0052b4" d="M0 167h512v178H0z" />
    </FlagSvg>
  )
}

export function FlagVietnamese(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#d80027" d="M0 0h512v512H0Z" />
      <path fill="#ffda44" d="m176 378 208-150H128l208 150-80-244Z" />
    </FlagSvg>
  )
}

export function FlagIndonesian(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="m0 256 249.6-41.3L512 256v256H0z" />
      <path fill="#d80027" d="M0 0h512v256H0z" />
    </FlagSvg>
  )
}

export function FlagCajunCreole(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <circle cx="256" cy="256" r="256" fill="#0052b4" />
      <g transform="translate(40, 40) scale(18)">
        <path
          fill="#ffda44"
          d="M12 2S9 4 9 7 11 12 11 16H10S10 14 9 12C7 8 3 10 3 13S5 16 5 16C5 13 8.5 13 8.5 16H7V18H10.5L9 20S10 21 11 20L12 22L13 20C14 21 15 20 15 20L13.5 18H17V16H15.5C15.5 13 19 13 19 16C19 16 21 16 21 13S17 8 15 12C14 14 14 16 14 16H13C13 12 15 10 15 7S12 2 12 2Z"
        />
      </g>
    </FlagSvg>
  )
}

export function FlagTexMex(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#0052b4" d="M0 0h167l64 256-64 256H0Z" />
      <path fill="#eee" d="m43.5 317 104-75h-128l104 75-40-122zM167 0h345v256l-173 64-172-64Z" />
      <path fill="#d80027" d="M167 256h345v256H167z" />
    </FlagSvg>
  )
}

export function FlagCaribbean(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#00a3e0" d="M0 0h512v256H0Z" />
      <path fill="#0052b4" d="M0 256h512v256H0Z" />
      <circle cx="256" cy="256" r="92" fill="#ffda44" />
      <path fill="#eee" opacity="0.3" d="M120 310c30-10 60-10 90 0s60 10 90 0 60-10 92 0v16c-32-10-62-10-92 0s-60 10-90 0-60-10-90 0z" />
    </FlagSvg>
  )
}

export function FlagMiddleEastern(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M41.3 121.9 512 167v178L43.8 391.3z" />
      <path fill="#333" d="M0 0h512v167H111z" />
      <path fill="#6da544" d="M111 345h401v167H0z" />
      <path fill="#d80027" d="M0 0v512l256-256z" />
    </FlagSvg>
  )
}

export function FlagKorean(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#eee" d="M0 0h512v512H0Z" />
      <path fill="#333" d="m350 335 24-24 16 16-24 23zm-39 39 24-24 15 16-23 24zm87 8 23-24 16 16-24 24zm-40 39 24-23 16 15-24 24Zm16-63 24-23 15 15-23 24zm-39 40 23-24 16 16-24 24Zm-257-226 23-24 16 16-24 24zm39-39 24-24 15 16-23 24zm-40-39 24-24 16 16-24 24zm39-39 24-24 16 16-24 24zm-87-9 24-24 15 16-23 24zm39-39 24-24 16 16-24 24zm141 334 24 24-16 16-24-24zm39 39 24 24-16 16-24-24zm-8-87 24 24-16 16-24-24zm39 39 24 24-16 16-24-24zm63-16 23 24-16 16-23-24zm39 40 24 24-16 16-24-24Zm-226-257 24 24-16 16-24-24zm39 39 24 24-16 16-24-24zm-40-39 24 24-16 16-24-24zm40 39 24 24-16 16-24-24zm-9-87 24 24-16 16-24-24zm40 39 24 24-16 16-24-24Z" />
      <path fill="#d80027" d="M188 188a96 96 0 0 1 136 136c-38 37-174-98-136-136Z" />
      <path fill="#0052b4" d="M188 188a96 96 0 0 0 136 136c-38 37-174-98-136-136Z" />
    </FlagSvg>
  )
}

export function FlagGlobal(props: FlagProps) {
  return (
    <FlagSvg {...props}>
      <path fill="#4189dd" d="M0 0h512v512H0z" />
      <circle cx="256" cy="256" r="178" fill="none" stroke="#eee" strokeWidth={16} />
      <ellipse cx="256" cy="256" rx="90" ry="178" fill="none" stroke="#eee" strokeWidth={16} />
      <line x1="78" y1="256" x2="434" y2="256" stroke="#eee" strokeWidth={16} />
      <line x1="105" y1="170" x2="407" y2="170" stroke="#eee" strokeWidth={14} />
      <line x1="105" y1="342" x2="407" y2="342" stroke="#eee" strokeWidth={14} />
    </FlagSvg>
  )
}

export function getCuisineFlag(cuisine: string | null, props?: FlagProps): ReactNode {
  if (!cuisine) return null
  const norm = cuisine.trim().toLowerCase()
  if (!norm) return null
  if (norm === 'american' || norm === 'us' || norm === 'usa') return <FlagAmerican {...props} />
  if (norm === 'italian' || norm === 'italy') return <FlagItalian {...props} />
  if (norm === 'mexican' || norm === 'mexico') return <FlagMexican {...props} />
  if (norm === 'chinese' || norm === 'china') return <FlagChinese {...props} />
  if (norm === 'japanese' || norm === 'japan') return <FlagJapanese {...props} />
  if (norm === 'dominican' || norm === 'dominican republic') return <FlagDominican {...props} />
  if (norm === 'cuban' || norm === 'cuba') return <FlagCuban {...props} />
  if (norm === 'french' || norm === 'france') return <FlagFrench {...props} />
  if (norm === 'spanish' || norm === 'spain') return <FlagSpanish {...props} />
  if (norm === 'greek' || norm === 'greece') return <FlagGreek {...props} />
  if (norm === 'indian' || norm === 'india') return <FlagIndian {...props} />
  if (norm === 'thai' || norm === 'thailand') return <FlagThai {...props} />
  if (norm === 'vietnamese' || norm === 'vietnam') return <FlagVietnamese {...props} />
  if (norm === 'indonesian' || norm === 'indonesia') return <FlagIndonesian {...props} />
  if (norm.includes('cajun') || norm.includes('creole') || norm.includes('louisiana')) return <FlagCajunCreole {...props} />
  if (norm.includes('tex-mex') || norm.includes('texmex') || norm.includes('texas')) return <FlagTexMex {...props} />
  if (norm.includes('caribbean') || norm.includes('jamaic') || norm.includes('baham')) return <FlagCaribbean {...props} />
  if (norm.includes('middle east') || norm.includes('levant') || norm.includes('arab')) return <FlagMiddleEastern {...props} />
  if (norm.includes('korean') || norm.includes('korea')) return <FlagKorean {...props} />
  return <FlagGlobal {...props} />
}
