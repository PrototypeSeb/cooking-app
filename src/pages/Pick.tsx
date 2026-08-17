import { useCallback, useEffect, useState } from 'react'
import {
  fetchPickOptions,
  imageUrl,
  OfflineError,
  requestPick,
  submitOp,
  UnauthorizedError,
  type PickCard,
  type PickOptions,
  type PickRequest,
  type PickResult,
  type PickSlot,
} from '../lib/api'
import { IngredientMultiSelect } from '../components/IngredientMultiSelect'
import { RecipePlaceholderArt } from '../components/RecipePlaceholderArt'
import { Link, navigate } from '../router'

/**
 * §6.4 guided pick — "the flow Notion structurally could not offer."
 *
 * Deliberately ONE scrolling sheet of inputs, not a seven-step wizard.
 * §6.4 lists seven inputs and calls every one skippable; rendering them as
 * seven modal steps would mean seven taps before the app tells you
 * anything, which fails CLAUDE.md's "if a screen needs explaining, it's a
 * bug" harder than the Notion flow this replaces. The three inputs that
 * change the answer most (how many, which cuisines, effort) are visible on
 * open; the rest sit behind one "More options" disclosure. "Surprise me"
 * is reachable without touching any of it.
 *
 * Online-only, and honest about it: the recommender ranks against the whole
 * library, which §8.4 explicitly excludes from the offline cache.
 */

const SLOT_LABELS: Record<PickSlot, string> = { dinner: 'Dinners', lunch: 'Lunches', batch_prep: 'Batch prep' }

const REASON_LABELS: Record<string, string> = {
  cuisine: 'Cuisine you picked',
  useUp: 'Uses what you have',
  staleness: "Haven't made it lately",
  componentInStock: 'Component already made',
  equipment: 'Equipment you picked',
}

const EFFORT_LABELS: Record<string, string> = { low: 'Quick', medium: 'Medium', project: 'Project' }

function Stepper({ label, value, onChange, max = 10 }: { label: string; value: number; onChange: (n: number) => void; max?: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-neutral-700">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(Math.max(0, value - 1))}
          aria-label={`One fewer ${label}`}
          className="h-11 w-11 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
        >
          −
        </button>
        <span className="w-5 text-center text-sm font-medium tabular-nums text-neutral-800">{value}</span>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          aria-label={`One more ${label}`}
          className="h-11 w-11 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
        >
          +
        </button>
      </div>
    </div>
  )
}

function CardTile({
  card,
  kept,
  onToggleKeep,
  onReroll,
  busy,
}: {
  card: PickCard
  kept: boolean
  onToggleKeep: () => void
  onReroll: () => void
  busy: boolean
}) {
  return (
    <div className={`flex gap-3 rounded-lg border p-2.5 ${kept ? 'border-accent-600 bg-accent-50' : 'border-neutral-200 bg-neutral-0'}`}>
      <Link to={`/recipes/${card.slug}`} className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-neutral-100">
        {card.heroImageKey ? (
          <img src={imageUrl(card.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />
        ) : (
          <RecipePlaceholderArt title={card.title} cuisine={card.cuisine} />
        )}
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link to={`/recipes/${card.slug}`} className="truncate text-sm font-medium text-neutral-800">
          {card.title}
        </Link>
        <p className="text-xs text-neutral-500">
          {[card.cuisine, EFFORT_LABELS[card.effort], card.cookTimeMinutes ? `~${card.cookTimeMinutes} min` : null]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {card.reasons.length > 0 && (
          <p className="text-xs text-accent-700">{card.reasons.map((r) => REASON_LABELS[r]).filter(Boolean).join(' · ')}</p>
        )}
        {card.missingComponents.length > 0 && (
          <p className="text-xs text-amber-700">Needs a component you haven't made yet</p>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-1">
        <button
          type="button"
          onClick={onToggleKeep}
          aria-pressed={kept}
          className={`rounded-full px-2.5 py-3.5 text-xs font-medium ${
            kept ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
          }`}
        >
          {kept ? 'Kept' : 'Keep'}
        </button>
        {!kept && (
          <button
            type="button"
            onClick={onReroll}
            disabled={busy}
            className="rounded-full bg-neutral-100 px-2.5 py-3.5 text-xs font-medium text-neutral-600 hover:bg-neutral-200 disabled:opacity-50"
          >
            Swap
          </button>
        )}
      </div>
    </div>
  )
}

export function Pick({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [options, setOptions] = useState<PickOptions | null>(null)
  const [result, setResult] = useState<PickResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showMore, setShowMore] = useState(false)
  const [accepted, setAccepted] = useState(false)

  const [dinners, setDinners] = useState(4)
  const [lunches, setLunches] = useState(2)
  const [batchPrep, setBatchPrep] = useState(1)
  const [cuisines, setCuisines] = useState<string[]>([])
  const [useEffortMix, setUseEffortMix] = useState(false)
  const [lowCount, setLowCount] = useState(2)
  const [projectCount, setProjectCount] = useState(1)
  const [useUp, setUseUp] = useState<number[]>([])
  const [onSpecial, setOnSpecial] = useState<number[]>([])
  const [equipment, setEquipment] = useState<string[]>([])
  const [avoid, setAvoid] = useState<number[]>([])

  // Kept cards and rerolled-away recipes are the only state that has to
  // survive between calls — the shortlist itself is recomputed server-side
  // from them every time (see routes/pick.ts).
  //
  // `kept` holds ONLY the recipes the user explicitly tapped Keep on — it is
  // the single source of truth for every card's Kept/Keep UI (see `isKept`
  // below). It is a *different* thing from the `locked` field sent on a
  // `requestPick` call: that field is a call-time pin list used to freeze
  // every other card in place for a reroll (see `reroll`'s comment). A
  // reroll's pin list must never be written into `kept` — do that and every
  // card the user never touched renders as "Kept" the moment a sibling card
  // is swapped, because the server dutifully echoes `locked: true` back on
  // each pinned card. That is the bug this comment exists to prevent: keep
  // "what the user chose" and "what this one request pinned" as two
  // variables, always.
  const [kept, setKept] = useState<{ slot: PickSlot; recipeId: number }[]>([])
  const [excluded, setExcluded] = useState<number[]>([])

  const [acceptedNudge, setAcceptedNudge] = useState(false)
  const [nudgeDismissed, setNudgeDismissed] = useState(false)

  const loadOptions = useCallback(() => {
    setError(null)
    fetchPickOptions()
      .then(setOptions)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError('Could not load the picker.')
      })
  }, [onUnauthorized])

  useEffect(loadOptions, [loadOptions])

  const run = useCallback(
    async (overrides: Partial<PickRequest> = {}) => {
      setBusy(true)
      setError(null)
      const request: PickRequest = {
        dinners,
        lunches,
        batchPrep,
        cuisines,
        effortMix: useEffortMix ? { low: lowCount, project: projectCount } : null,
        useUp,
        onSpecial,
        equipment,
        avoid,
        locked: kept,
        exclude: excluded,
        ...overrides,
      }
      try {
        setResult(await requestPick(request))
      } catch (err) {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError('Could not build a shortlist. Try again.')
      } finally {
        setBusy(false)
      }
    },
    [dinners, lunches, batchPrep, cuisines, useEffortMix, lowCount, projectCount, useUp, onSpecial, equipment, avoid, kept, excluded, onUnauthorized],
  )

  // The only place `kept` is written to from user action — this is what
  // decides a card's Kept/Keep state (see `isKept`), never `card.locked`
  // from the server response.
  function toggleKeep(card: PickCard) {
    setKept((prev) =>
      prev.some((k) => k.recipeId === card.recipeId)
        ? prev.filter((k) => k.recipeId !== card.recipeId)
        : [...prev, { slot: card.slot, recipeId: card.recipeId }],
    )
  }

  // A card reads as "Kept" only if the user explicitly tapped Keep on it —
  // never from `card.locked`, which the server also sets true on every card
  // pinned by a reroll (see `kept`'s comment above and `reroll` below).
  function isKept(card: PickCard) {
    return kept.some((k) => k.recipeId === card.recipeId)
  }

  /**
   * §6.4's "reroll any single card without losing the others." Everything
   * currently on screen except the rejected card is pinned for this one
   * server call via the request's `locked` field, the rejected one is
   * excluded, and a fresh seed is sent — so only that one position can
   * change.
   *
   * That pin list is deliberately NOT written into `kept`. `kept` is the
   * user's explicit Keep choices and drives the UI; the pin list is a
   * call-time-only override that tells the server "hold everything else
   * steady while you replace this one." Merging the two was the original
   * bug: writing the pin list into the same state that drives the Kept
   * badge made every card the user never tapped Keep on light up as
   * "Kept" after a single Swap.
   */
  async function reroll(card: PickCard) {
    if (result === null) return
    const pinned = result.cards
      .filter((c) => c.recipeId !== card.recipeId)
      .map((c) => ({ slot: c.slot, recipeId: c.recipeId }))
    const nextExcluded = [...excluded, card.recipeId]
    setExcluded(nextExcluded)
    await run({ locked: pinned, exclude: nextExcluded, seed: Math.floor(Math.random() * 1_000_000) })
  }

  async function surprise() {
    setKept([])
    setExcluded([])
    await run({ surprise: true, locked: [], exclude: [], seed: Math.floor(Math.random() * 1_000_000) })
  }

  /**
   * Accept → §6.4's "meals land in the week's pool, unassigned. Day
   * assignment happens in F6." Written through the existing `plan.add_entry`
   * op — guided pick adds no new write path (routes/pick.ts's header).
   */
  async function accept() {
    if (result === null) return
    setBusy(true)
    for (const card of result.cards) {
      await submitOp('plan.add_entry', { recipeId: card.recipeId, slot: card.slot, assignedDate: null })
    }
    if (result.nudge !== null && acceptedNudge) {
      await submitOp('plan.add_entry', { recipeId: result.nudge.recipeId, slot: 'breakfast', assignedDate: null })
      await submitOp('breakfast.resolve_suggestion', { recipeId: result.nudge.recipeId, outcome: 'accepted' })
    }
    setBusy(false)
    setAccepted(true)
    navigate('/plan')
  }

  async function dismissNudge() {
    if (result?.nudge == null) return
    setNudgeDismissed(true)
    await submitOp('breakfast.resolve_suggestion', { recipeId: result.nudge.recipeId, outcome: 'dismissed' })
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6">
        <p className="text-sm text-neutral-600">Choosing meals needs a connection — it looks across your whole library.</p>
        <p className="mt-2 text-sm text-neutral-400">Your plan and grocery list still work offline.</p>
      </div>
    )
  }

  const bySlot = new Map<PickSlot, PickCard[]>()
  for (const card of result?.cards ?? []) {
    if (!bySlot.has(card.slot)) bySlot.set(card.slot, [])
    bySlot.get(card.slot)!.push(card)
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-28 sm:px-6">
      <div>
        <h1 className="text-xl font-medium text-neutral-800">Pick this week's meals</h1>
        <p className="text-sm text-neutral-500">Answer as much or as little as you like.</p>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>{error}</span>
          {!options && (
            <button type="button" onClick={loadOptions} className="shrink-0 font-medium underline hover:no-underline">
              Reload
            </button>
          )}
        </div>
      )}

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
        <h2 className="text-sm font-medium text-neutral-700">How many?</h2>
        <Stepper label="Dinners" value={dinners} onChange={setDinners} />
        <Stepper label="Lunches" value={lunches} onChange={setLunches} />
        <Stepper label="Batch prep" value={batchPrep} onChange={setBatchPrep} max={5} />
        {/* §6.4.1: breakfasts are deliberately not asked about. */}
        <p className="text-xs text-neutral-400">Breakfasts fill themselves in from your rotation.</p>
      </section>

      {options && options.cuisines.length > 0 && (
        <section className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
          <h2 className="text-sm font-medium text-neutral-700">In the mood for…</h2>
          <div className="flex flex-wrap gap-1.5">
            {options.cuisines.map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => setCuisines((prev) => (prev.includes(c.name) ? prev.filter((x) => x !== c.name) : [...prev, c.name]))}
                className={`rounded-full px-3 py-3.5 text-xs font-medium ${
                  cuisines.includes(c.name) ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
        <label className="flex items-center gap-2 text-sm font-medium text-neutral-700">
          <input type="checkbox" checked={useEffortMix} onChange={(e) => setUseEffortMix(e.target.checked)} className="h-4 w-4" />
          Mix of quick and project meals
        </label>
        {useEffortMix && (
          <>
            <Stepper label="Quick" value={lowCount} onChange={setLowCount} max={dinners} />
            <Stepper label="Project" value={projectCount} onChange={setProjectCount} max={dinners} />
            {/* Honest about a shallow tier rather than silently backfilling
                without saying so — only 6 recipes qualify as `project`. */}
            {options && projectCount > options.effortCounts.project && (
              <p className="text-xs text-amber-700">
                Only {options.effortCounts.project} project-length recipes exist so far — the rest will be filled with whatever fits best.
              </p>
            )}
          </>
        )}
      </section>

      <button
        type="button"
        onClick={() => setShowMore((s) => !s)}
        className="self-start text-sm font-medium text-accent-600 hover:underline"
      >
        {showMore ? 'Fewer options' : 'More options'}
      </button>

      {showMore && (
        <section className="flex flex-col gap-5 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
          <IngredientMultiSelect label="Use up" hint="Leftovers you'd like to cook through" selected={useUp} onChange={setUseUp} />
          <IngredientMultiSelect label="On special this week" selected={onSpecial} onChange={setOnSpecial} />
          <IngredientMultiSelect label="Avoid this week" selected={avoid} onChange={setAvoid} />
          {options && options.equipment.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-neutral-700">Cooking on…</span>
              <div className="flex flex-wrap gap-1.5">
                {options.equipment.map((e) => (
                  <button
                    key={e.name}
                    type="button"
                    onClick={() => setEquipment((prev) => (prev.includes(e.name) ? prev.filter((x) => x !== e.name) : [...prev, e.name]))}
                    className={`rounded-full px-3 py-3.5 text-xs font-medium ${
                      equipment.includes(e.name) ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                    }`}
                  >
                    {e.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setKept([])
            setExcluded([])
            run({ locked: [], exclude: [], seed: Math.floor(Math.random() * 1_000_000) })
          }}
          disabled={busy}
          className="flex-1 rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-700 disabled:opacity-50"
        >
          {busy ? 'Thinking…' : result ? 'Start over' : 'Show me options'}
        </button>
        <button
          type="button"
          onClick={surprise}
          disabled={busy}
          className="rounded-lg border border-neutral-200 bg-neutral-0 px-4 py-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
        >
          Surprise me
        </button>
      </div>

      {result && (
        <>
          {result.shortfalls.map((s) => (
            <p key={s.slot} className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Only found {s.filled} of {s.requested} {SLOT_LABELS[s.slot].toLowerCase()} that fit — try loosening a filter.
            </p>
          ))}

          {(['dinner', 'lunch', 'batch_prep'] as const).map((slot) => {
            const cards = bySlot.get(slot) ?? []
            if (cards.length === 0) return null
            return (
              <section key={slot} className="flex flex-col gap-2">
                <h2 className="text-sm font-medium text-neutral-700">{SLOT_LABELS[slot]}</h2>
                {cards.map((card) => (
                  <CardTile
                    key={card.recipeId}
                    card={card}
                    kept={isKept(card)}
                    busy={busy}
                    onToggleKeep={() => toggleKeep(card)}
                    onReroll={() => reroll(card)}
                  />
                ))}
              </section>
            )
          })}

          {result.breakfasts.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h2 className="text-sm font-medium text-neutral-700">Breakfasts</h2>
              <p className="text-xs text-neutral-400">From your standing rotation.</p>
              <ul className="flex flex-wrap gap-1.5">
                {result.breakfasts.map((b) => (
                  <li key={b.recipeId} className="rounded-full bg-neutral-100 px-3 py-1.5 text-xs text-neutral-600">
                    {b.title}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* §6.4.1's nudge — one card, never a list, dismissible in one tap. */}
          {result.nudge && !nudgeDismissed && (
            <section className="flex flex-col gap-2 rounded-xl border border-accent-200 bg-accent-50 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-accent-700">Something new for breakfast?</p>
              <p className="text-sm font-medium text-neutral-800">{result.nudge.title}</p>
              <p className="text-xs text-neutral-500">You've never made this one.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAcceptedNudge((a) => !a)}
                  className={`rounded-full px-3 py-3.5 text-xs font-medium ${
                    acceptedNudge ? 'bg-accent-600 text-white' : 'bg-neutral-0 text-accent-700 ring-1 ring-accent-200'
                  }`}
                >
                  {acceptedNudge ? 'Added' : 'Add it'}
                </button>
                <button type="button" onClick={dismissNudge} className="rounded-full px-3 py-3.5 text-xs font-medium text-neutral-500">
                  Not this time
                </button>
              </div>
            </section>
          )}

          <button
            type="button"
            onClick={accept}
            disabled={busy || accepted || result.cards.length === 0}
            className="rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-700 disabled:opacity-50"
          >
            Add {result.cards.length} to this week
          </button>
        </>
      )}
    </div>
  )
}
