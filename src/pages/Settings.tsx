import { useCallback, useEffect, useState } from 'react'
import {
  fetchRecipes,
  fetchSettings,
  OfflineError,
  submitOp,
  UnauthorizedError,
  type AppSettings,
  type RecipeSummary,
} from '../lib/api'
import { getTimings, subscribeTimings, type TimingEntry } from '../lib/timing'
import { Link } from '../router'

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
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
      <h2 className="text-sm font-medium text-neutral-800">Connection speed</h2>
      <p className="text-xs text-neutral-500">
        The last {timings.length === 0 ? '' : timings.length + ' of '}20 requests this app has made, most recent first. "cache" means it
        came from what's already on your phone — it should read near 0ms.
      </p>
      {timings.length === 0 ? (
        <p className="text-sm text-neutral-400">Nothing recorded yet this session.</p>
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
    </section>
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
export function Settings({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[] | undefined>(undefined)
  const [data, setData] = useState<AppSettings | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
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

  async function removeFromRotation(recipeId: number) {
    setBusy(true)
    await submitOp('rotation.remove', { recipeId })
    setBusy(false)
    load()
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6">
        <p className="text-sm text-neutral-600">Settings need a connection.</p>
      </div>
    )
  }
  if (error) {
    return <p className="p-6 text-center text-sm text-neutral-500">Couldn't load settings. Check your connection and reload.</p>
  }
  if (recipes === undefined || data === undefined) {
    return <p className="p-6 text-center text-sm text-neutral-400">Loading…</p>
  }

  const inRotation = new Set(data.rotation.map((r) => r.recipeId))
  const available = recipes.filter((r) => r.mealType === 'Breakfast' && !r.isComponent && !inRotation.has(r.id))

  return (
    <div className={`mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6 ${busy ? 'opacity-70' : ''}`}>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium text-neutral-800">Settings</h1>
        <Link to="/pantry" className="text-sm font-medium text-accent-600 hover:underline">
          Pantry
        </Link>
      </div>

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
        <h2 className="text-sm font-medium text-neutral-800">Breakfast rotation</h2>
        <p className="text-xs text-neutral-500">These fill in automatically each week. No weekly decision needed.</p>

        {data.rotation.length === 0 ? (
          <p className="text-sm text-neutral-400">Nothing in the rotation yet — add a few below.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {data.rotation.map((r) => (
              <li key={r.recipeId}>
                <button
                  type="button"
                  onClick={() => removeFromRotation(r.recipeId)}
                  title={r.autoJoined ? 'Joined on its own after you cooked it twice' : undefined}
                  className="rounded-full bg-accent-600 px-2.5 py-1 text-xs font-medium text-white"
                >
                  {r.title}
                  {r.autoJoined && <span className="opacity-70"> ·auto</span>} ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        {available.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-accent-600">Add a breakfast</summary>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {available.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => addToRotation(r)}
                    className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-200"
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
            <span className="block text-xs text-neutral-400">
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
            <span className="block text-xs text-neutral-400">
              Based on how often you normally buy them. Needs a few shopping trips before it says anything.
            </span>
          </span>
        </label>
      </section>

      <ConnectionTimings />
    </div>
  )
}
