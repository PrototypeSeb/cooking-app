import { useEffect, useState } from 'react'
import { fetchPlan, rebuildGroceryList, submitOp } from '../lib/api'
import { navigate } from '../router'

/**
 * The step between the + menu's "New meal plan" and the planner itself.
 *
 * WHY IT EXISTS. "New meal plan" went straight to /pick, which never
 * started anything new — it added to whatever pool was already there. That
 * was survivable while the pool reset on a weekly timer, but Session 10
 * deleted that timer on purpose (a clock the user can't see must not
 * discard data they haven't finished with), so a pool now persists until
 * someone explicitly ends it. Without this prompt the only way to end one
 * is the quiet "Start a fresh pool" control at the bottom of the Plan
 * screen — which is nowhere near the button people actually press when
 * they sit down to plan a week.
 *
 * Asked for as "a super quick pop-up when I select generate a new meal
 * plan that asks me if I want to clear the current plan and grocery list
 * before making the plan", so: two taps maximum, and it does not appear at
 * all when the pool is empty (there is nothing to clear, and a prompt with
 * one real answer is just a speed bump).
 *
 * Starting fresh is undoable — `plan.start_new` is reversed by
 * `plan.discard_new`, and Plan.tsx offers exactly that on the empty state.
 * The rebuild is the part that is NOT undoable, which is why it is a
 * checkbox the user can clear rather than something that just happens: a
 * rebuild deletes every `needed` row on the old list.
 */
export function NewPlanPrompt({ onClose }: { onClose: () => void }) {
  const [poolSize, setPoolSize] = useState<number | null>(null)
  const [rebuild, setRebuild] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchPlan()
      .then((plan) => {
        if (cancelled) return
        const size = plan.entries.filter((e) => e.status !== 'skipped').length
        // Nothing to clear — skip the question entirely rather than asking
        // one with a single sensible answer.
        if (size === 0) {
          onClose()
          navigate('/pick')
          return
        }
        setPoolSize(size)
      })
      .catch(() => {
        // Can't tell what's in the pool (offline, or the read failed).
        // Guessing would be worse than the old behaviour, so fall back to
        // exactly the old behaviour.
        if (!cancelled) {
          onClose()
          navigate('/pick')
        }
      })
    return () => {
      cancelled = true
    }
  }, [onClose])

  async function startFresh() {
    setBusy(true)
    await submitOp('plan.start_new', {})
    // Best-effort and deliberately not awaited into a failure path: the
    // new plan is what matters, and the grocery list can always be rebuilt
    // by hand from Grocery or Plan. Blocking the planner on a slow rebuild
    // would be the worse trade.
    if (rebuild) await rebuildGroceryList().catch(() => undefined)
    onClose()
    navigate('/pick')
  }

  function addToIt() {
    onClose()
    navigate('/pick')
  }

  // Held back until the pool size is known: flashing "you have 0 meals"
  // for a frame before the real number is worse than a beat of nothing.
  if (poolSize === null) return null

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center" role="dialog" aria-modal="true" aria-label="New meal plan">
      <button type="button" onClick={onClose} aria-label="Dismiss" className="flex-1 sm:hidden" />
      <div
        className="blend-rise flex w-full flex-col gap-3 rounded-t-[34px] bg-neutral-50 px-4 pt-5 sm:max-w-md sm:rounded-[34px] sm:pb-5"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
      >
        <h2 className="text-[22px]">Start fresh?</h2>
        <p className="text-[13.5px] leading-[1.5] font-semibold text-neutral-700">
          Your pool still has {poolSize} {poolSize === 1 ? 'meal' : 'meals'} in it.
        </p>

        <label className="flex items-center gap-2.5 rounded-[22px] bg-neutral-0 px-3.5 py-3">
          <input
            type="checkbox"
            checked={rebuild}
            onChange={(e) => setRebuild(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-sage-700"
          />
          <span className="text-[13px] font-semibold text-neutral-800">Rebuild the grocery list too</span>
        </label>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={startFresh}
            disabled={busy}
            className="font-display flex min-h-12 items-center justify-center rounded-full bg-sage-700 px-4 text-[15px] text-white hover:bg-sage-800 disabled:opacity-60"
          >
            {busy ? 'Starting…' : 'Start a fresh pool'}
          </button>
          <button
            type="button"
            onClick={addToIt}
            disabled={busy}
            className="flex min-h-12 items-center justify-center rounded-full bg-neutral-200 px-4 text-[14px] font-bold text-neutral-900 hover:bg-neutral-300 disabled:opacity-60"
          >
            Add to what's there
          </button>
        </div>
        <p className="px-1 text-[11.5px] font-semibold text-neutral-600">
          Starting fresh can be undone from the pool screen.
        </p>
      </div>
    </div>
  )
}
