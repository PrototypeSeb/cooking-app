/**
 * §8.4a follow-up: Addendum 2's real-device finding (docs/PROGRESS.md) was
 * that a barely-visible "Loading…" in 14px grey read as "blank" and "the
 * app is broken," not "still working" — on a weak connection, where a
 * loading state is shown far more often and for longer, that reads worse,
 * not better. These are plain shape-of-the-real-layout placeholders (no
 * shimmer animation beyond a shared `animate-pulse`, no library) — cheap to
 * build, and "this is clearly a page that's arriving" is the whole job.
 */
export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-neutral-200 ${className}`} />
}

export function SkeletonText({ className = '' }: { className?: string }) {
  return <div className={`h-3.5 animate-pulse rounded bg-neutral-200 ${className}`} />
}

/** A stand-in for one `RecipeCard`/`PlanEntryCard`-shaped tile: image + two text lines. */
export function SkeletonCard({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <SkeletonBlock className="aspect-4/3 w-full" />
      <SkeletonText className="w-4/5" />
      <SkeletonText className="w-2/5" />
    </div>
  )
}

/** A stand-in for one grocery-item/plan-entry row: a checkbox-sized square plus two text lines. */
export function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 py-2">
      <SkeletonBlock className="h-5 w-5 shrink-0" />
      <div className="flex flex-1 flex-col gap-1.5">
        <SkeletonText className="w-3/5" />
        <SkeletonText className="w-2/5" />
      </div>
    </div>
  )
}
