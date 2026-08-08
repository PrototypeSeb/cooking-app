import { useEffect, useState, type ReactNode } from 'react'
import { fetchIngredientDetail, UnauthorizedError, type IngredientDetail } from '../lib/api'
import { getCachedIngredientMaster } from '../lib/offline/cache'
import { Link } from '../router'

/**
 * §6.9 — the thing Sebastian says he misses from Notion: tap an ingredient,
 * see its own record. Read-only. Tappable from the grocery list (Grocery.tsx:
 * WhySheet's "About X" row, and a same-name cluster's heading) and from a
 * recipe's ingredient list (RecipeDetail.tsx, matched lines only).
 *
 * Bottom sheet on phone, centered from `sm:` up — matches every other
 * overlay in the app (WhySheet, QuickAdd, FilterSheet, SubstitutePicker),
 * rather than the centered-at-every-size the original spec sketched.
 *
 * `sourcing_type` and `manual_override` are never in the API response this
 * reads (workers/api/src/routes/plans.ts's `getIngredientDetail`) — §6.6 is
 * explicit those stay settings-only, and this modal is reachable from the
 * grocery list. Empty fields (today: `containsAllergens`/`substitutes` for
 * every ingredient, `usageFrequency`/`cookingRoles` for most — see
 * docs/PROGRESS.md) are omitted rather than shown blank.
 */

const PANTRY_LABELS: Record<string, string> = {
  in_stock: 'Have it',
  low: 'Running low',
  out_of_stock: 'Out',
}

// Lightly reworded from the raw `cooking_roles` values. 0001_initial_schema.sql
// §5.2's own comment spells the salt/fat/acid one `Salt-Fat-Acid Essential`,
// but the live, transform-seeded data (verified against the real 389-row
// master) actually stores `Salt Fat Acid - Essential` — the schema comment
// wasn't the ground truth here, so this key matches what's really in the
// database rather than the doc.
const ROLE_LABELS: Record<string, string> = {
  'Salt Fat Acid - Essential': 'Essential — salt, fat, or acid',
  'Dried Flavorings': 'Dried seasoning',
  'Wet Flavoring': 'Wet flavoring',
  'Sauce Creation': 'Sauce base',
  'Meal Component': 'Meal component',
  Baking: 'Baking',
  Frying: 'For frying',
}

type LoadState = 'loading' | 'ready' | 'offline' | 'error'

interface PartialIngredient {
  name: string
  defaultStore: string | null
  groceryLocation: string[]
  substituteNames: string[]
}

function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warning' }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        tone === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-neutral-100 text-neutral-600'
      }`}
    >
      {children}
    </span>
  )
}

export function IngredientDetailModal({ ingredientId, onClose }: { ingredientId: number; onClose: () => void }) {
  const [detail, setDetail] = useState<IngredientDetail | null>(null)
  const [partial, setPartial] = useState<PartialIngredient | null>(null)
  const [status, setStatus] = useState<LoadState>('loading')
  const [showAllUsedIn, setShowAllUsedIn] = useState(false)

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setDetail(null)
    setPartial(null)
    setShowAllUsedIn(false)

    fetchIngredientDetail(ingredientId)
      .then((d) => {
        if (cancelled) return
        setDetail(d)
        setStatus('ready')
      })
      .catch(async (err) => {
        if (cancelled) return
        // A session expiring mid-modal is rare and already handled by
        // whichever primary screen (Grocery/RecipeDetail) owns
        // `onUnauthorized` — this modal doesn't need its own copy of that
        // wiring, just a plain error state rather than pretending it's an
        // offline-cache situation.
        if (err instanceof UnauthorizedError) {
          setStatus('error')
          return
        }
        // Offline (or any other network failure): fall back to whatever the
        // ingredient master cache already has (§8.4's existing offline set —
        // name/store/aisle/substitute ids) rather than a blank error.
        const master = await getCachedIngredientMaster()
        const found = master?.find((m) => m.id === ingredientId)
        if (cancelled) return
        if (found) {
          setPartial({
            name: found.name,
            defaultStore: found.defaultStore,
            groceryLocation: found.groceryLocation,
            substituteNames: found.substitutes.map((id) => master?.find((m) => m.id === id)?.name).filter((n): n is string => Boolean(n)),
          })
          setStatus('offline')
        } else {
          setStatus('error')
        }
      })

    return () => {
      cancelled = true
    }
  }, [ingredientId])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const title = detail?.name ?? partial?.name ?? 'Ingredient'
  const usedInRecipes = detail?.usedIn.recipes ?? []
  const visibleUsedIn = showAllUsedIn ? usedInRecipes : usedInRecipes.slice(0, 6)

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${title} details`}
        className="flex max-h-[80svh] w-full flex-col rounded-t-2xl bg-neutral-0 pb-[env(safe-area-inset-bottom)] sm:max-w-md sm:rounded-2xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 p-4">
          <h2 className="text-base font-medium text-neutral-800">{title}</h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-500 hover:text-neutral-700">
            Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          {status === 'loading' && <p className="text-sm text-neutral-400">Loading…</p>}

          {status === 'error' && <p className="text-sm text-neutral-500">Couldn't load this ingredient. Check your connection and try again.</p>}

          {status === 'offline' && partial && (
            <>
              {partial.defaultStore && <p className="text-sm text-neutral-700">Usually from {partial.defaultStore}</p>}
              {partial.groceryLocation.length > 0 && <p className="text-sm text-neutral-700">Aisle: {partial.groceryLocation.join(', ')}</p>}
              {partial.substituteNames.length > 0 && (
                <p className="text-sm text-neutral-700">Can swap for: {partial.substituteNames.join(' · ')}</p>
              )}
              <p className="text-xs text-neutral-400">The rest needs a connection.</p>
            </>
          )}

          {status === 'ready' && detail && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {detail.ingredientType && <Chip>{detail.ingredientType}</Chip>}
                {detail.isSpecialtyStore && <Chip>Specialty trip</Chip>}
              </div>

              {detail.defaultStore && <p className="text-sm text-neutral-700">Usually from {detail.defaultStore}</p>}
              {detail.groceryLocation.length > 0 && <p className="text-sm text-neutral-700">Aisle: {detail.groceryLocation.join(', ')}</p>}

              {(detail.pantry.status || detail.pantry.lastPurchasedAt) && (
                <p className="text-sm text-neutral-700">
                  {detail.pantry.status && (PANTRY_LABELS[detail.pantry.status] ?? detail.pantry.status)}
                  {detail.pantry.status && detail.pantry.lastPurchasedAt && ' — '}
                  {detail.pantry.lastPurchasedAt && `Last bought ${detail.pantry.lastPurchasedAt.slice(0, 10)}`}
                </p>
              )}

              {detail.usageFrequency && <p className="text-sm text-neutral-700">Used {detail.usageFrequency.toLowerCase()}</p>}

              {detail.cookingRoles.length > 0 && (
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase">What it's for</p>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.cookingRoles.map((role) => (
                      <Chip key={role}>{ROLE_LABELS[role] ?? role}</Chip>
                    ))}
                  </div>
                </div>
              )}

              {detail.containsAllergens.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detail.containsAllergens.map((a) => (
                    <Chip key={a} tone="warning">
                      Contains {a}
                    </Chip>
                  ))}
                </div>
              )}

              {detail.substitutes.length > 0 && (
                <p className="text-sm text-neutral-700">
                  Can swap for:{' '}
                  {detail.substitutes
                    .map((s) => `${s.name}${s.pantryStatus === 'in_stock' ? ' (in stock)' : ''}`)
                    .join(' · ')}
                </p>
              )}

              <div className="flex flex-col gap-1 border-t border-neutral-100 pt-3">
                <p className="text-sm font-medium text-neutral-700">
                  {detail.usedIn.count === 0 ? 'Not used in any saved recipe yet' : `Used in ${detail.usedIn.count} recipe${detail.usedIn.count === 1 ? '' : 's'}`}
                </p>
                {visibleUsedIn.length > 0 && (
                  <ul className="flex flex-col divide-y divide-neutral-100">
                    {visibleUsedIn.map((r) => (
                      <li key={r.slug}>
                        <Link to={`/recipes/${r.slug}`} onClick={onClose} className="block truncate py-1.5 text-sm text-accent-700 hover:underline">
                          {r.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {!showAllUsedIn && detail.usedIn.count > visibleUsedIn.length && (
                  <button type="button" onClick={() => setShowAllUsedIn(true)} className="self-start text-xs font-medium text-accent-600 hover:underline">
                    Show all {detail.usedIn.count}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
