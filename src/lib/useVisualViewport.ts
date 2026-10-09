import { useEffect, useState } from 'react'

/**
 * Enough of `window.visualViewport` to position a `fixed` overlay against
 * the *visible* viewport instead of the layout viewport.
 */
export interface VisualViewportMetrics {
  /**
   * Height of the visual viewport, in CSS px. Apply this as an overlay's
   * inline `height` (instead of `inset-0` / a `%`/`svh` height) so its
   * bottom edge lands on top of the iOS keyboard rather than underneath it.
   */
  height: number
  /**
   * Offset of the visual viewport's top edge from the layout viewport's
   * top edge, in CSS px. Normally 0; Safari can make it non-zero while
   * panning the visual viewport to keep a focused input on screen. Apply
   * alongside `height` as the overlay's inline `top`.
   */
  offsetTop: number
}

/**
 * Tracks `window.visualViewport`'s height/offsetTop so a `position: fixed`
 * bottom sheet can be sized against the *visual* viewport rather than the
 * layout viewport.
 *
 * Why this is needed: iOS Safari's on-screen keyboard shrinks only the
 * visual viewport — the layout viewport (what `100vh`/`svh` and `fixed`
 * positioning are measured against) never changes size. A sheet pinned with
 * `fixed inset-0` therefore stays anchored to the *layout* viewport's
 * bottom edge, which the keyboard now covers, pushing the sheet's header
 * and search input off screen. Sizing the overlay from `visualViewport`
 * instead keeps it matched to what's actually visible.
 *
 * `window.visualViewport` isn't available everywhere — notably jsdom, the
 * environment this hook's own test (and every component test that renders
 * it) runs in. When it's missing, this hook falls back to the layout
 * viewport's own height with a 0 offset: the exact numbers that reproduce
 * today's `fixed inset-0` behaviour, so nothing regresses on a browser (or
 * test) without the API. It still listens for `resize` in that fallback
 * path so rotation/window-resize stay accurate — it just has no keyboard
 * awareness, same as before this hook existed.
 */
export function useVisualViewport(): VisualViewportMetrics {
  const [metrics, setMetrics] = useState<VisualViewportMetrics>(() => readMetrics())

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) {
      const onResize = () => setMetrics(readMetrics())
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }

    const onChange = () => setMetrics(readMetrics())
    vv.addEventListener('resize', onChange)
    vv.addEventListener('scroll', onChange)
    // The viewport may have moved between the initial (pre-effect) read and
    // this subscription — sync once more now that listeners are attached.
    onChange()
    return () => {
      vv.removeEventListener('resize', onChange)
      vv.removeEventListener('scroll', onChange)
      // When an overlay sized off visualViewport unmounts (e.g. QuickAdd or
      // SubstitutePicker closes), ensure any leftover visual viewport panning
      // is snapped back to the layout viewport so fixed chrome (TabBar) realigns.
      if (
        typeof window !== 'undefined' &&
        typeof window.scrollTo === 'function' &&
        !navigator.userAgent.includes('jsdom')
      ) {
        try {
          window.scrollTo(0, window.scrollY)
        } catch {}
      }
    }
  }, [])

  return metrics
}

function readMetrics(): VisualViewportMetrics {
  const vv = typeof window !== 'undefined' ? window.visualViewport : undefined
  if (vv) {
    return { height: vv.height, offsetTop: vv.offsetTop }
  }
  return {
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
    offsetTop: 0,
  }
}
