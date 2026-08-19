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
 */

import type { ReactNode } from 'react'

interface IconProps {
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
