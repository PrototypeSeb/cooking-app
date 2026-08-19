import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

/** How many separate upward flicks it takes to bring the header back. One
 * number to tune later — see the file-level comment for why it's 2, not 1. */
const UP_GESTURES_TO_REVEAL = 2
/** Never hide while still this close to the top — otherwise there's no way
 * to get the search box back except by scrolling away from it first. */
const HIDE_AFTER_PX = 64
/** Sub-pixel/jitter scroll deltas below this don't count as a direction. */
const DELTA_FLOOR_PX = 4
/** A pause at least this long between scroll events ends the current
 * gesture, so the next movement (even same-direction) starts a new one. */
const GESTURE_IDLE_MS = 180

export interface UseHideOnScrollResult {
  /** Whether the header should be hidden right now. */
  hidden: boolean
}

/**
 * Auto-hides a sticky header on scroll-down, and brings it back only after
 * `UP_GESTURES_TO_REVEAL` separate upward gestures — not one long upward
 * drag. A "gesture" ends on a direction reversal or on `GESTURE_IDLE_MS` of
 * no scroll events, so two flicks in the same direction with a pause
 * between them count as two gestures, and one continuous drag counts as
 * one no matter how far it travels. That's a deliberate product choice, not
 * an implementation accident: revealing on any upward scroll made the bar
 * flicker in and out during ordinary browsing (a small upward correction
 * mid-scroll was enough to pop it back), and this requirement exists
 * specifically to fix that.
 *
 * Scroll source: the app scrolls the window on phones, but at the `lg:`
 * breakpoint `App.tsx` scrolls content inside `lg:overflow-y-auto`
 * containers instead. Rather than ancestor-walk to find "the" scrolling
 * element, this listens once on `window` with `capture: true` (scroll
 * events on an element don't bubble, but capture still sees them on the
 * way down) and reads the offset off whichever element the event actually
 * fired on.
 *
 * `headerRef` is optional and, when given, suppresses hiding while it
 * contains `document.activeElement` — otherwise typing in a header search
 * field scrolls the results underneath it and the field you're typing in
 * scrolls itself off screen.
 */
export function useHideOnScroll(headerRef?: RefObject<HTMLElement | null>): UseHideOnScrollResult {
  const [hidden, setHidden] = useState(false)

  // Mutable gesture-tracking state that must survive across scroll events
  // without re-subscribing the listener or triggering renders of its own.
  const lastOffsetRef = useRef(0)
  const lastDirectionRef = useRef<'up' | 'down' | null>(null)
  const lastEventTimeRef = useRef(0)
  const upGestureCountRef = useRef(0)
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const onScroll = (e: Event) => {
      const target = e.target
      const offset =
        target === document || target === document.documentElement
          ? window.scrollY
          : (target as HTMLElement).scrollTop

      const now = Date.now()
      const idleElapsed = now - lastEventTimeRef.current > GESTURE_IDLE_MS
      const delta = offset - lastOffsetRef.current
      lastOffsetRef.current = offset
      lastEventTimeRef.current = now

      if (idleTimerRef.current !== undefined) {
        clearTimeout(idleTimerRef.current)
        idleTimerRef.current = undefined
      }

      if (offset < HIDE_AFTER_PX) {
        setHidden(false)
        lastDirectionRef.current = null
        upGestureCountRef.current = 0
        return
      }

      if (headerRef?.current?.contains(document.activeElement)) {
        return
      }

      if (delta > DELTA_FLOOR_PX) {
        setHidden(true)
        lastDirectionRef.current = 'down'
        upGestureCountRef.current = 0
      } else if (delta < -DELTA_FLOOR_PX) {
        if (lastDirectionRef.current !== 'up' || idleElapsed) {
          upGestureCountRef.current += 1
          if (upGestureCountRef.current >= UP_GESTURES_TO_REVEAL) {
            setHidden(false)
          }
        }
        lastDirectionRef.current = 'up'
      }

      // A pause after this event also ends the gesture, even with no
      // further scrolling — without this, a flick that's followed by
      // stillness (rather than a new scroll) never resets `lastDirection`,
      // so the eventual next flick would be wrongly seen as a continuation.
      idleTimerRef.current = setTimeout(() => {
        lastDirectionRef.current = null
      }, GESTURE_IDLE_MS)
    }

    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
      if (idleTimerRef.current !== undefined) {
        clearTimeout(idleTimerRef.current)
      }
    }
  }, [headerRef])

  return { hidden }
}
