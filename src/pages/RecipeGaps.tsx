import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchRecipeGaps, RECIPE_GAP_KEYS, UnauthorizedError, type RecipeGapKey, type RecipeGapQueue } from '../lib/api'
import { Link } from '../router'
import { IconArrowRight, IconRefresh } from '../components/BlendIcons'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'

/**
 * §6.9b's sibling for recipes: what is missing across the library, and the
 * shortest route to filling it in.
 *
 * WHY. The library is 253 recipes carried over from Notion, and the import
 * could only bring what Notion held — 130 have no cover image, 172 have no
 * steps, 188 have no source. Until now the only way to find them was to
 * scroll the library looking for holes. Asked for as something to "knock
 * out in batches when I have free time at my PC or my phone", which is the
 * whole shape of this screen: a filter, a count, and rows that go straight
 * to the thing that fixes them.
 *
 * WHICH CHECKS COUNT IS A SETTING, NOT A RULE. All seven are computed
 * server-side for every recipe and the selection lives here, in the UI,
 * because what counts as incomplete changes with how much time is free — a
 * Sunday afternoon is photos, ten minutes on a phone is meal types. The
 * server taking that decision would bake it somewhere it cannot be changed
 * from. Persisted to localStorage so the selection survives a visit; this
 * is a per-device preference with no server meaning, which is exactly what
 * localStorage is for (same call as RecipeLibrary's filter persistence).
 *
 * COMPONENTS ARE TREATED DIFFERENTLY, and it is not cosmetic. A marinade
 * legitimately has no cuisine and usually no cover photo, so counting
 * those as gaps would bury the real library under noise. But a component
 * with NO INGREDIENTS is a genuine fault: `buildMealDrivenLines` walks it,
 * gets an empty list, and contributes nothing to the grocery list without
 * saying so (grocery/generate.ts). That one is never exempt.
 */

const STORAGE_KEY = 'cooking-app:recipe-gap-checks:v1'

const GAP_LABELS: Record<RecipeGapKey, string> = {
  photo: 'No photo',
  steps: 'No steps',
  source: 'No source',
  mealType: 'No meal type',
  cuisine: 'No cuisine',
  cookTime: 'No cook time',
  ingredients: 'No ingredients',
}

/** Checks a component is exempt from — see the docblock. */
const COMPONENT_EXEMPT = new Set<RecipeGapKey>(['photo', 'cuisine', 'source', 'mealType'])

const DEFAULT_CHECKS: RecipeGapKey[] = ['photo', 'steps', 'source', 'mealType']

function loadChecks(): RecipeGapKey[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_CHECKS
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_CHECKS
    const valid = parsed.filter((k): k is RecipeGapKey => (RECIPE_GAP_KEYS as readonly string[]).includes(k))
    return valid.length > 0 ? valid : DEFAULT_CHECKS
  } catch {
    return DEFAULT_CHECKS
  }
}

/** Which of the chosen checks this recipe actually fails. */
export function gapsFor(
  row: { isComponent: boolean; gaps: Record<RecipeGapKey, boolean> },
  checks: RecipeGapKey[],
): RecipeGapKey[] {
  return checks.filter((k) => {
    if (!row.gaps[k]) return false
    if (row.isComponent && COMPONENT_EXEMPT.has(k)) return false
    return true
  })
}

export function RecipeGaps({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [queue, setQueue] = useState<RecipeGapQueue | undefined>(undefined)
  const [error, setError] = useState(false)
  const [checks, setChecks] = useState<RecipeGapKey[]>(loadChecks)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(() => {
    setError(false)
    setRefreshing(true)
    fetchRecipeGaps()
      .then(setQueue)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
      .finally(() => setRefreshing(false))
  }, [onUnauthorized])

  useEffect(load, [load])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(checks))
    } catch {
      // A per-device convenience. Private mode throwing here must not take
      // the screen down with it.
    }
  }, [checks])

  function toggle(key: RecipeGapKey) {
    setChecks((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const rows = useMemo(() => {
    if (!queue) return []
    return queue.recipes
      .map((r) => ({ row: r, missing: gapsFor(r, checks) }))
      .filter((r) => r.missing.length > 0)
      // Most-incomplete first: a recipe missing four things is worth more
      // of a sitting than one missing only a cuisine.
      .sort((a, b) => b.missing.length - a.missing.length || a.row.title.localeCompare(b.row.title))
  }, [queue, checks])

  if (error) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6">
        <h1 className="text-[26px]">What is missing</h1>
        <p className="rounded-[24px] bg-accent-100 px-4 py-3 text-sm font-semibold text-accent-900">
          Could not load the library.{' '}
          <button type="button" onClick={load} className="font-bold underline">
            Try again
          </button>
        </p>
      </div>
    )
  }

  if (!queue) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6">
        <SkeletonText className="w-48" />
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-16" />
        <SkeletonBlock className="h-16" />
      </div>
    )
  }

  const total = queue.recipes.length

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6 lg:pt-8 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[26px]">What is missing</h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={load}
            disabled={refreshing}
            aria-label="Refresh recipe gaps"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            <IconRefresh size={18} className={refreshing ? 'animate-spin text-accent-800' : ''} />
          </button>
          <Link to="/settings" className="inline-flex min-h-11 items-center text-[13px] font-bold text-accent-800 hover:text-accent-700">
            Done
          </Link>
        </div>
      </div>

      <p className="text-[13px] font-semibold text-neutral-700">
        {rows.length === 0
          ? `Nothing missing across ${total} recipes, by these checks.`
          : `${rows.length} of ${total} recipes need something.`}
      </p>

      <section className="flex flex-col gap-2 rounded-[26px] bg-neutral-0 p-3.5 shadow-sm shadow-neutral-900/8">
        <span className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">COUNT IT AS MISSING IF IT HAS…</span>
        <div className="flex flex-wrap gap-1.5">
          {RECIPE_GAP_KEYS.map((key) => {
            const on = checks.includes(key)
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(key)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-bold ${
                  on ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                }`}
              >
                {GAP_LABELS[key]}
                <span className={on ? 'text-white/75' : 'text-neutral-600'}>{queue.totals[key]}</span>
              </button>
            )
          })}
        </div>
      </section>

      <ul className="flex flex-col gap-2">
        {rows.map(({ row, missing }) => {
          // A photo is the only gap not fixed in the editor, so a recipe
          // missing one goes to the detail screen (where PhotoStrip lives)
          // and everything else goes straight to the editor.
          const target = missing.includes('photo') ? `/recipes/${row.slug}` : `/recipes/${row.slug}/edit`
          return (
            <li key={row.recipeId}>
              <Link
                to={target}
                className="flex min-h-11 items-center gap-3 rounded-[24px] bg-neutral-0 px-4 py-3 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-display text-[14.5px] leading-[1.3] font-semibold text-pretty">
                    {row.title}
                    {row.isComponent && <span className="ml-1.5 text-[11px] font-bold text-neutral-600">· component</span>}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {missing.map((m) => (
                      <span key={m} className="rounded-full bg-accent-100 px-2 py-0.5 text-[10.5px] font-bold text-accent-800">
                        {GAP_LABELS[m]}
                      </span>
                    ))}
                  </span>
                </span>
                <IconArrowRight />
              </Link>
            </li>
          )
        })}
      </ul>

      {rows.length === 0 && (
        <p className="rounded-[26px] bg-neutral-0 p-6 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
          All caught up — turn on another check above to find more.
        </p>
      )}
    </div>
  )
}
