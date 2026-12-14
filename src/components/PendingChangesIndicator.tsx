import { useEffect, useState } from 'react'
import type { OpType } from '../lib/api'
import { discardFailedOp, getQueueStatus, subscribeQueueStatus, type OutboxOp, type QueueStatus } from '../lib/offline/queue'

const OP_LABELS: Record<OpType, string> = {
  'plan.add_entry': 'Add to plan',
  'plan.move_entry': 'Move meal',
  'plan.remove_entry': 'Remove meal',
  'plan.set_status': 'Mark cooked/skipped',
  'plan.start_new': 'Start a fresh pool',
  'plan.discard_new': 'Undo starting a fresh pool',
  'grocery.set_status': 'Grocery item update',
  'grocery.add_manual': 'Add grocery item',
  'grocery.set_amount': 'Edit amount',
  'grocery.complete_trip': 'Complete trip',
  'pantry.set_status': 'Pantry update',
  'pantry.bulk_set_status': 'Pantry sweep',
  'component.set_stock': 'Freezer stock update',
  'breakfast.resolve_suggestion': 'Breakfast suggestion',
  'rotation.add': 'Add to breakfast rotation',
  'rotation.remove': 'Remove from breakfast rotation',
  'rotation.reorder': 'Reorder breakfast rotation',
  'settings.set': 'Settings change',
  'recipe.create': 'Save new recipe',
  'recipe.clone': 'Clone recipe',
  'recipe.update': 'Update recipe details',
  'recipe.replace_ingredients': 'Update recipe ingredients',
  'recipe.replace_steps': 'Update recipe steps',
  'recipe.replace_components': 'Update recipe components',
  'recipe.set_hero_image': 'Set recipe cover photo',
  'recipe.delete': 'Delete recipe',
  'ingredient.link_text': 'Link ingredient text',
  'ingredient.unlink_text': 'Unlink ingredient text',
  'text.set_never_purchase': 'Never-buy text rule',
  'ingredient.set_never_purchase': 'Never-buy ingredient rule',
  'ingredient.create': 'Add ingredient',
  'ingredient.create_from_text': 'Create ingredient from text',
  'ingredient.split_text': 'Split ingredient text',
  'ingredient.update': 'Update ingredient',
  'ingredient.merge': 'Combine duplicate ingredients',
  'ingredient.set_nutrition': 'Update ingredient nutrition',
  'ingredient.clear_nutrition': 'Clear ingredient nutrition',
  'ingredient.set_unit_weight': 'Save unit weight',
  'ingredient.clear_unit_weight': 'Remove unit weight',
  'ingredient.dismiss_duplicate': 'Dismiss duplicate suggestion',
  'ingredient.undismiss_duplicate': 'Restore duplicate suggestion',
}

function FailedOpRow({ op, onDiscarded }: { op: OutboxOp; onDiscarded: () => void }) {
  const [discarding, setDiscarding] = useState(false)
  return (
    <li className="flex items-center justify-between gap-2 py-2 text-sm">
      <div className="min-w-0">
        <p className="truncate text-neutral-800">{OP_LABELS[op.type] ?? op.type}</p>
        {op.lastError && <p className="truncate text-xs text-neutral-700">{op.lastError}</p>}
      </div>
      <button
        type="button"
        disabled={discarding}
        onClick={async () => {
          setDiscarding(true)
          await discardFailedOp(op.opId)
          onDiscarded()
        }}
        className="shrink-0 text-xs font-medium text-neutral-700 hover:text-neutral-700 disabled:opacity-50"
      >
        Discard
      </button>
    </li>
  )
}

/**
 * §8.4: "a quiet 'N changes pending' indicator, never a blocking spinner."
 * Global, not per-page (one badge for the whole app) — renders nothing at
 * all when the outbox is empty, so it has zero footprint the other ~99% of
 * the time this app is used online with nothing queued.
 *
 * Failure handling (queue.ts's terminal `failed` state — a genuine server
 * rejection, not a stale-LWW no-op and not a network hiccup, both of which
 * stay `pending` and retry automatically): surfaced here, never silently
 * dropped, never retried forever. Tap to see what failed and discard it.
 */
export function PendingChangesIndicator() {
  const [status, setStatus] = useState<QueueStatus | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    getQueueStatus().then(setStatus).catch(() => {})
    return subscribeQueueStatus(setStatus)
  }, [])

  if (!status || (status.pendingCount === 0 && status.failed.length === 0)) return null

  const hasFailures = status.failed.length > 0

  return (
    // `fixed`, so — same as TabBar — body's safe-area padding never reaches
    // it; this pill sits at the same top-right corner as the Dynamic Island
    // on the exact phones this was found on, so it gets the same treatment.
    <div className="fixed right-3 z-30" style={{ top: 'calc(env(safe-area-inset-top) + 0.75rem)' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`rounded-full px-2.5 py-1 text-xs font-medium shadow-sm ${
          hasFailures ? 'bg-accent-100 text-accent-800' : 'bg-neutral-800/90 text-white'
        }`}
      >
        {hasFailures
          ? `${status.failed.length} need${status.failed.length === 1 ? 's' : ''} attention`
          : `${status.pendingCount} change${status.pendingCount === 1 ? '' : 's'} pending`}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute top-9 right-0 z-20 w-72 rounded-xl border border-neutral-200 bg-neutral-0 p-3 shadow-lg">
            {status.pendingCount > 0 && (
              <p className="pb-2 text-xs text-neutral-700">
                {status.pendingCount} change{status.pendingCount === 1 ? '' : 's'} will sync automatically once you're back online.
              </p>
            )}
            {hasFailures && (
              <>
                <p className="text-xs font-medium text-accent-800">Couldn't apply — safe to discard or leave for later:</p>
                <ul className="divide-y divide-neutral-100">
                  {status.failed.map((op) => (
                    <FailedOpRow key={op.opId} op={op} onDiscarded={() => getQueueStatus().then(setStatus)} />
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
