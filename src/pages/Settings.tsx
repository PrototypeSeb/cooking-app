import { useCallback, useEffect, useState } from 'react'
import {
  fetchCleanupQueue,
  fetchDuplicateIngredients,
  fetchPantry,
  fetchRecipeGaps,
  fetchRecipes,
  fetchSettings,
  logout,
  OfflineError,
  submitOp,
  UnauthorizedError,
  type AppSettings,
  type RecipeSummary,
} from '../lib/api'
import { isDemoMode } from '../lib/demo'
import { isStandalone } from '../lib/offline/install-prompt'
import { getTimings, subscribeTimings, type TimingEntry } from '../lib/timing'
import { Link } from '../router'
import { IconRefresh } from '../components/BlendIcons'

/**
 * §8.4a: there's no way to measure real click-to-response latency from this
 * environment — every verdict on "is it fast" so far has come from
 * Sebastian testing on his own phone. This is the cheap alternative to a
 * Mac + Safari's remote inspector: the last 20 real requests, in-app,
 * updating live via `subscribeTimings` (timing.ts) as they happen elsewhere
 * in the app. A `cache` row near 0ms is the cache-first change (api.ts)
 * actually doing its job; a `network` row is what the connection itself
 * took, cache or no cache.
 */
function ConnectionTimings() {
  const [timings, setTimings] = useState<readonly TimingEntry[]>(() => getTimings())

  useEffect(() => subscribeTimings(setTimings), [])

  return (
    // <details>, collapsed by default — same disclosure pattern as "Add a
    // breakfast" above. This is a diagnostic panel (raw endpoint paths, ms
    // counters), not a household-facing feature; "hide the machinery"
    // applies here as much as anywhere else in the app, and it was
    // previously always-expanded in front of every visitor.
    <details className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
      <summary className="cursor-pointer text-sm font-medium text-neutral-800">Connection speed</summary>
      {/* neutral-600, not -500: -500 measured ~3.7:1 against this
          background, under WCAG AA's 4.5:1. */}
      <p className="text-xs text-neutral-600">
        The last {timings.length === 0 ? '' : timings.length + ' of '}20 requests this app has made, most recent first. "cache" means it
        came from what's already on your phone — it should read near 0ms.
      </p>
      {timings.length === 0 ? (
        <p className="text-sm text-neutral-600">Nothing recorded yet this session.</p>
      ) : (
        <ul className="flex flex-col gap-1 font-mono text-xs">
          {timings.map((t, i) => (
            <li key={i} className="flex items-center gap-2 text-neutral-600">
              <span
                className={`w-14 shrink-0 rounded px-1.5 py-0.5 text-center font-sans font-medium ${
                  t.kind === 'cache' ? 'bg-accent-100 text-accent-700' : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {t.kind}
              </span>
              <span className={`w-16 shrink-0 text-right tabular-nums ${!t.ok ? 'text-red-600' : ''}`}>{t.durationMs}ms</span>
              <span className="truncate">{t.label}</span>
              {!t.ok && <span className="shrink-0 text-red-600">failed</span>}
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}

/**
 * §6.4.1's two settings requirements, in one place: the standing breakfast
 * rotation is "editable in settings rather than re-litigated every
 * Saturday", and the nudge has an off switch ("if it becomes noise, it
 * dies"). The staple-overdue hint (§6.6) gets the same treatment, since it
 * is the only other thing here that can generate unprompted noise.
 *
 * The rotation is read from the server (`GET /api/settings`) and written
 * through the `rotation.*` ops — never held locally as the source of truth,
 * per CLAUDE.md. Recipe titles come from `fetchRecipes` because the picker
 * below needs every breakfast, not only the ones already in the rotation.
 */
/** One row of the fill-in-what's-missing hub. `badge` is for a second,
 * differently-shaped backlog living behind the same link — today only the
 * duplicate-ingredient pairs inside /cleanup, which would otherwise be
 * invisible until you opened it. */
function HubRow({
  to,
  title,
  detail,
  badge,
  onRefresh,
  refreshing,
}: {
  to: string
  title: string
  detail: string
  badge: string | null
  onRefresh?: () => void
  refreshing?: boolean
}) {
  return (
    <div className="group relative flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-0 hover:border-accent-400">
      <Link
        to={to}
        className="flex min-h-11 flex-1 items-center justify-between gap-3 p-4 pr-2"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-neutral-800">{title}</span>
          <span className="text-xs text-neutral-600">{detail}</span>
          {badge !== null && (
            <span className="mt-1 w-fit rounded-full bg-accent-100 px-2 py-0.5 text-[10.5px] font-bold text-accent-800">{badge}</span>
          )}
        </span>
        <span className="shrink-0 text-neutral-600" aria-hidden>
          ›
        </span>
      </Link>
      {onRefresh && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onRefresh()
          }}
          disabled={refreshing}
          aria-label={`Refresh ${title}`}
          className="mr-3 flex h-9 w-9 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50"
        >
          <IconRefresh size={15} className={refreshing ? 'animate-spin text-accent-800' : ''} />
        </button>
      )}
    </div>
  )
}

export function Settings({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[] | undefined>(undefined)
  const [data, setData] = useState<AppSettings | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  // Same convention as Plan/Home/Grocery's removal undo: not held per-row,
  // since the row that triggers a remove is the row about to unmount.
  const [removedRotation, setRemovedRotation] = useState<Array<{ recipeId: number; title: string }>>([])
  // Phase 8: the entry point to /cleanup carries an outstanding count so
  // the work is visible without opening it — but it's a genuinely separate
  // request from the two above, and a countless link is a completely fine
  // fallback (the page it links to says the real numbers itself). Kept out
  // of the Promise.all/catch chain on purpose: a cleanup-count failure must
  // never turn into a broken Settings screen, so it fails silently to
  // `null` rather than joining `offline`/`error`.
  const [cleanupGroups, setCleanupGroups] = useState<number | null>(null)
  // Session 11: two more counts, same rules as the one above — each its
  // own request, each failing silently to null, none of them able to
  // break Settings. Three small reads rather than one combined endpoint
  // because they are three unrelated questions with three different
  // failure modes, and a combined one would make all three unavailable
  // whenever any single one broke.
  const [duplicatePairs, setDuplicatePairs] = useState<number | null>(null)
  const [recipeGaps, setRecipeGaps] = useState<number | null>(null)
  const [stapleBacklog, setStapleBacklog] = useState<number | null>(null)
  const [refreshingHub, setRefreshingHub] = useState<Record<string, boolean>>({})

  async function refreshCleanup() {
    setRefreshingHub((prev) => ({ ...prev, cleanup: true }))
    try {
      const [q, d] = await Promise.all([fetchCleanupQueue(), fetchDuplicateIngredients()])
      setCleanupGroups(q.totals.groups)
      setDuplicatePairs(d.totals.pairs + (d.totals.vague ?? 0))
    } catch {
      // ignore
    } finally {
      setRefreshingHub((prev) => ({ ...prev, cleanup: false }))
    }
  }

  async function refreshGaps() {
    setRefreshingHub((prev) => ({ ...prev, gaps: true }))
    try {
      const q = await fetchRecipeGaps()
      setRecipeGaps(q.recipes.filter((r) => Object.values(r.gaps).some(Boolean)).length)
    } catch {
      // ignore
    } finally {
      setRefreshingHub((prev) => ({ ...prev, gaps: false }))
    }
  }

  async function refreshStaples() {
    setRefreshingHub((prev) => ({ ...prev, staples: true }))
    try {
      const p = await fetchPantry()
      const n = p.categories.reduce(
        (acc, c) => acc + c.items.filter((i) => i.sourcingType === 'Auto-Trigger' && i.status !== 'in_stock').length,
        0,
      )
      setStapleBacklog(n)
    } catch {
      // ignore
    } finally {
      setRefreshingHub((prev) => ({ ...prev, staples: false }))
    }
  }

  async function refreshAllHub() {
    await Promise.all([refreshCleanup(), refreshGaps(), refreshStaples()])
  }

  const load = useCallback(() => {
    setOffline(false)
    setError(false)
    Promise.all([fetchRecipes(), fetchSettings()])
      .then(([all, settings]) => {
        setRecipes(all)
        setData(settings)
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError(true)
      })
    fetchCleanupQueue()
      .then((q) => setCleanupGroups(q.totals.groups))
      .catch(() => setCleanupGroups(null))
    fetchDuplicateIngredients()
      // Both backlogs live behind the same link, so the badge counts both.
      .then((q) => setDuplicatePairs(q.totals.pairs + (q.totals.vague ?? 0)))
      .catch(() => setDuplicatePairs(null))
    fetchRecipeGaps()
      .then((q) => {
        // The headline number is "recipes needing SOMETHING", not the sum
        // of every gap — one recipe missing four things is one job.
        setRecipeGaps(q.recipes.filter((r) => Object.values(r.gaps).some(Boolean)).length)
      })
      .catch(() => setRecipeGaps(null))
    fetchPantry()
      .then((p) => {
        const n = p.categories.reduce(
          (acc, c) => acc + c.items.filter((i) => i.sourcingType === 'Auto-Trigger' && i.status !== 'in_stock').length,
          0,
        )
        setStapleBacklog(n)
      })
      .catch(() => setStapleBacklog(null))
  }, [onUnauthorized])

  useEffect(load, [load])

  async function setSetting(key: string, value: boolean) {
    setBusy(true)
    setData((prev) => (prev ? { ...prev, settings: { ...prev.settings, [key]: String(value) } } : prev))
    await submitOp('settings.set', { key, value: String(value) })
    setBusy(false)
    load()
  }

  async function addToRotation(recipe: RecipeSummary) {
    setBusy(true)
    await submitOp('rotation.add', { recipeId: recipe.id })
    setBusy(false)
    load()
  }

  async function removeFromRotation(recipe: { recipeId: number; title: string }) {
    setBusy(true)
    setRemovedRotation((prev) => [...prev, recipe])
    await submitOp('rotation.remove', { recipeId: recipe.recipeId })
    setBusy(false)
    load()
  }

  async function undoRemoveFromRotation(recipe: { recipeId: number; title: string }) {
    setRemovedRotation((prev) => prev.filter((r) => r.recipeId !== recipe.recipeId))
    setBusy(true)
    await submitOp('rotation.add', { recipeId: recipe.recipeId })
    setBusy(false)
    load()
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6 lg:pt-8 lg:pb-10">
        <p className="text-sm text-neutral-600">Settings need a connection.</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-700">Couldn't load settings.</p>
        <button
          type="button"
          onClick={load}
          className="rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          Reload
        </button>
      </div>
    )
  }
  if (recipes === undefined || data === undefined) {
    return <p className="p-6 text-center text-sm text-neutral-600">Loading…</p>
  }

  const inRotation = new Set(data.rotation.map((r) => r.recipeId))
  const available = recipes.filter((r) => r.mealType === 'Breakfast' && !r.isComponent && !inRotation.has(r.id))

  return (
    <div className={`mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6 lg:pt-8 lg:pb-10 ${busy ? 'opacity-70' : ''}`}>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium text-neutral-800">Settings</h1>
        {/* Points at Home, not Pantry: the Blend redesign moved the way IN
            to this screen (the gear) from Pantry's header to Home's, and the
            tab bar lights Home while you're here. A back link to the tab you
            didn't come from strands you. */}
        <Link to="/home" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-bold text-accent-800 hover:bg-accent-50">
          Done
        </Link>
      </div>

      {/* Session 11: the Phase 8 entry point grew into a group of four.
          Household-facing wording throughout, not "unmatched
          recipe_ingredients rows" — CLAUDE.md's "hide the machinery".

          Each row carries its own outstanding count so the work is visible
          without opening anything, and a countless row is a completely
          fine fallback: the page it links to says the real numbers itself.
          Ordered by how much of a sitting each one is, shortest first. */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[11px] font-extrabold tracking-[0.1em] text-neutral-600">FILL IN WHAT'S MISSING</h2>
          <button
            type="button"
            onClick={refreshAllHub}
            disabled={Object.values(refreshingHub).some(Boolean)}
            aria-label="Refresh hub cards"
            className="flex h-8 w-8 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50"
          >
            <IconRefresh size={14} className={Object.values(refreshingHub).some(Boolean) ? 'animate-spin text-accent-800' : ''} />
          </button>
        </div>

        <HubRow
          to="/cleanup"
          title="Ingredient cleanup"
          detail={
            cleanupGroups === null
              ? 'Link recipe ingredients so the grocery list sorts itself'
              : cleanupGroups === 0
                ? 'Everything is linked'
                : cleanupGroups === 1
                  ? "1 recipe line isn't linked to an ingredient yet"
                  : `${cleanupGroups} recipe lines aren't linked to an ingredient yet`
          }
          badge={
            duplicatePairs === null || duplicatePairs === 0
              ? null
              : `${duplicatePairs} to look at`
          }
          onRefresh={refreshCleanup}
          refreshing={refreshingHub.cleanup}
        />

        <HubRow
          to="/gaps"
          title="What's missing from recipes"
          detail={
            recipeGaps === null
              ? 'Photos, steps, sources and meal types'
              : recipeGaps === 0
                ? 'Nothing missing'
                : recipeGaps === 1
                  ? '1 recipe needs something'
                  : `${recipeGaps} recipes need something`
          }
          badge={null}
          onRefresh={refreshGaps}
          refreshing={refreshingHub.gaps}
        />

        <HubRow
          to="/staples"
          title="Staples pass"
          detail={
            stapleBacklog === null
              ? 'Work through the staples that keep appearing on the list'
              : stapleBacklog === 0
                ? 'Every staple has been looked at'
                : stapleBacklog === 1
                  ? '1 staple is marked out of stock'
                  : `${stapleBacklog} staples are marked out of stock`
          }
          badge={null}
          onRefresh={refreshStaples}
          refreshing={refreshingHub.staples}
        />
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
        <h2 className="text-sm font-medium text-neutral-800">Breakfast rotation</h2>
        {/* neutral-600, not -500: -500 measured ~3.7:1 against this card
            background, under WCAG AA's 4.5:1. */}
        <p className="text-xs text-neutral-600">These fill in automatically whenever you plan. No decision needed.</p>

        {data.rotation.length === 0 && removedRotation.length === 0 ? (
          <p className="text-sm text-neutral-600">Nothing in the rotation yet — add a few below.</p>
        ) : (
          <>
            <ul className="flex flex-wrap gap-2">
              {data.rotation.map((r) => (
                <li
                  key={r.recipeId}
                  className="flex items-center gap-1 rounded-full bg-accent-700 py-1 pr-1 pl-3 text-xs font-medium text-white"
                >
                  <span>
                    {r.title}
                    {r.autoJoined && <span className="text-white/70"> · auto</span>}
                  </span>
                  {/* A separate remove control, not the whole chip — tapping
                      to read the chip used to be the same gesture as
                      deleting it, with zero undo. */}
                  <button
                    type="button"
                    onClick={() => removeFromRotation(r)}
                    aria-label={`Remove ${r.title} from the rotation`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-accent-800 hover:text-white"
                  >
                    ✕
                  </button>
                </li>
              ))}
              {removedRotation.map((r) => (
                <li
                  key={`removed-${r.recipeId}`}
                  className="flex items-center gap-1 rounded-full border border-dashed border-neutral-300 bg-neutral-50 py-1 pr-1 pl-3 text-xs text-neutral-600"
                >
                  <span className="truncate">Removed {r.title}</span>
                  <button
                    type="button"
                    onClick={() => undoRemoveFromRotation(r)}
                    className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-accent-800 hover:bg-accent-50"
                  >
                    Undo
                  </button>
                </li>
              ))}
            </ul>
            {/* Previously only a hover-only `title` tooltip, invisible on
                touch — now a plain, always-visible line instead of hiding
                the explanation behind an interaction. */}
            {data.rotation.some((r) => r.autoJoined) && (
              <p className="text-xs text-neutral-600">"· auto" means it joined on its own after you cooked it twice.</p>
            )}
          </>
        )}

        {available.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-accent-800">Add a breakfast</summary>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {available.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => addToRotation(r)}
                    className="rounded-full bg-neutral-100 px-2.5 py-3 text-xs font-medium text-neutral-600 hover:bg-neutral-200"
                  >
                    + {r.title}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
        <h2 className="text-sm font-medium text-neutral-800">Suggestions</h2>

        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={data.settings.breakfast_nudge_enabled !== 'false'}
            onChange={(e) => setSetting('breakfast_nudge_enabled', e.target.checked)}
            className="mt-0.5 h-4 w-4"
          />
          <span className="text-sm text-neutral-700">
            Suggest a new breakfast now and then
            {/* neutral-600, not -400: -400 measured ~2.5:1 against this
                background, well under WCAG AA's 4.5:1. */}
            <span className="block text-xs text-neutral-600">
              One idea a month, from breakfasts you've never made. Never more than one.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={data.settings.staple_overdue_hint_enabled !== 'false'}
            onChange={(e) => setSetting('staple_overdue_hint_enabled', e.target.checked)}
            className="mt-0.5 h-4 w-4"
          />
          <span className="text-sm text-neutral-700">
            Flag staples you probably ran out of
            <span className="block text-xs text-neutral-600">
              Based on how often you normally buy them. Needs a few shopping trips before it says anything.
            </span>
          </span>
        </label>
      </section>

      <ConnectionTimings />
      {!isDemoMode() && <InstallDiagnostics />}
      {!isDemoMode() && (
        <section className="flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-0 p-4">
          <div>
            <h2 className="text-sm font-medium text-neutral-800">Household session</h2>
            <p className="text-xs text-neutral-600">Lock this browser and require the household passcode again.</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-11 shrink-0 rounded-full border border-neutral-300 bg-neutral-50 px-4 text-xs font-bold text-neutral-800 hover:bg-neutral-100"
          >
            Sign out
          </button>
        </section>
      )}
    </div>
  )
}

/**
 * D-29's forensics.
 *
 * The installed PWA lost standalone mode and it took a live `curl` of two
 * origins to work out why (two hostnames bound to one Worker, a manifest
 * with no `id`, so iOS treated each origin as a different app). None of the
 * four facts needed to reach that conclusion were visible from inside the
 * app. They are now.
 *
 * Read as a snapshot, not live state: an actual install always relaunches
 * into a fresh page load, so nothing here can change under a mounted
 * component — the same reasoning as InstallBanner's `useState(isStandalone)`.
 */
const CANONICAL_ORIGIN = 'https://cooking.sebastianmoronta.com'

function InstallDiagnostics() {
  const [swScope, setSwScope] = useState<string>('checking…')

  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      setSwScope('unsupported')
      return
    }
    let cancelled = false
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!cancelled) setSwScope(reg ? reg.scope : 'not registered')
      })
      .catch(() => {
        if (!cancelled) setSwScope('unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const standalone = isStandalone()
  const origin = typeof window === 'undefined' ? '—' : window.location.origin
  const onCanonicalOrigin = origin === CANONICAL_ORIGIN

  const rows: Array<{ label: string; value: string; warn: boolean }> = [
    { label: 'Running as', value: standalone ? 'Installed app' : 'Browser tab', warn: !standalone },
    { label: 'Origin', value: origin, warn: !onCanonicalOrigin },
    { label: 'Service worker', value: swScope, warn: swScope === 'not registered' || swScope === 'unsupported' },
  ]

  return (
    <details className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
      <summary className="cursor-pointer text-sm font-medium text-neutral-800">Install</summary>
      <dl className="mt-3 flex flex-col gap-1.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 text-xs">
            <dt className="shrink-0 text-neutral-700">{row.label}</dt>
            <dd className={`truncate text-right ${row.warn ? 'font-bold text-accent-800' : 'text-neutral-800'}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
      {(!standalone || !onCanonicalOrigin) && (
        <p className="mt-2 text-xs text-neutral-800">
          For offline shopping to survive, this needs to run as an installed app from{' '}
          <span className="font-bold">cooking.sebastianmoronta.com</span>. If a home-screen icon is showing browser bars,
          delete it and re-add it from that address — an icon added from a different address stays a different app, and
          that can't be repaired in place.
        </p>
      )}
    </details>
  )
}
