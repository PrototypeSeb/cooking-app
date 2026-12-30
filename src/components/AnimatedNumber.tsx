import NumberFlow from '@number-flow/react'

function shouldUseStaticNumber(): boolean {
  if (typeof window === 'undefined') return true
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return true
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return true
  }
  return false
}

/**
 * Smooth rolling numeric counter powered by `@number-flow/react`.
 * Falls back to a plain `<span>` in SSR, jsdom unit tests, and when
 * `prefers-reduced-motion: reduce` is enabled so counters stay instant
 * and deterministic where animations shouldn't run.
 */
export function AnimatedNumber({
  value,
  className,
}: {
  value: number
  className?: string
}) {
  if (shouldUseStaticNumber()) {
    return <>{value}</>
  }
  return <NumberFlow value={value} className={className} />
}
