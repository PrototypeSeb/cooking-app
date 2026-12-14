/**
 * Phase 2B (§8.4) — pure functions that patch an already-cached Plan/
 * GroceryList document to reflect a just-queued op, immediately, before the
 * network round-trip completes (or while there's no network at all). See
 * queue.ts's header for why this has to be persisted into the cache rather
 * than left as component-level React state.
 *
 * Deliberately NOT a general "replay ops.ts's SQL against a JSON doc"
 * engine — only patches the fields the UI actually reads. Anything these
 * functions don't touch (pantry writes, substitutes[] logging, component
 * stock/freezer effects, real server-assigned ids) reconciles for free the
 * next time real network data lands (queue.ts's reconcileAfterFlush).
 *
 * `plan.add_entry` is deliberately NOT optimistically applied — it needs
 * recipe display data (title/slug/image/cookTime) that isn't available
 * offline: adding a *new* meal to the plan means browsing the recipe
 * library first, and §8.4 explicitly excludes the library from the offline
 * cache. The op still queues durably and applies for real once online; the
 * plan just won't show it locally until then.
 */
import { canonicalizeUnit } from '../../../shared/ingredients'
import type { GroceryItem, GroceryList, IngredientMasterItem, OpType, Plan, PlanEntry } from '../api'

export interface QueuedOpLike {
  opId: string
  type: OpType
  payload: Record<string, unknown>
  clientTs: string
}

/** Deterministic, small, negative — just needs to not collide with real (positive) server ids for the lifetime of one offline session. */
export function tempId(opId: string): number {
  let hash = 0
  for (let i = 0; i < opId.length; i++) hash = (hash * 31 + opId.charCodeAt(i)) | 0
  return -Math.abs(hash) - 1
}

function patchItem(item: GroceryItem, op: QueuedOpLike, ingredientMaster: readonly IngredientMasterItem[]): GroceryItem {
  const { status, skipReason = null, substitutedIngredientId = null, amountTotal, unit } = op.payload as {
    status?: string
    skipReason?: string | null
    substitutedIngredientId?: number | null
    amountTotal?: number | null
    unit?: string | null
  }

  if (op.type === 'grocery.set_status' && status !== undefined) {
    const isSubstituting = status === 'skipped' && skipReason === 'substituting'
    return {
      ...item,
      status: status as GroceryItem['status'],
      skipReason: status === 'skipped' ? (skipReason as GroceryItem['skipReason']) : null,
      substitutedIngredientName: isSubstituting
        ? (ingredientMaster.find((i) => i.id === substitutedIngredientId)?.name ?? item.substitutedIngredientName)
        : null,
    }
  }

  if (op.type === 'grocery.set_amount') {
    const canonUnit = canonicalizeUnit(unit ?? null)
    const nextAmt = amountTotal ?? null
    return {
      ...item,
      amountTotal: nextAmt,
      unit: canonUnit,
      quantities: nextAmt !== null || canonUnit !== null ? [{ amount: nextAmt, unit: canonUnit }] : [],
    }
  }

  return item
}

export function applyGroceryOpOptimistically(
  list: GroceryList,
  op: QueuedOpLike,
  ingredientMaster: readonly IngredientMasterItem[] = [],
): GroceryList {
  switch (op.type) {
    case 'grocery.set_status':
    case 'grocery.set_amount': {
      const { itemId } = op.payload as { itemId: number }
      const patch = (items: GroceryItem[]) => items.map((i) => (i.id === itemId ? patchItem(i, op, ingredientMaster) : i))
      return { ...list, items: patch(list.items), staples: patch(list.staples) }
    }

    case 'grocery.add_manual': {
      const { ingredientId = null, displayName = null, amountTotal = null, unit: rawUnit = null } = op.payload as {
        ingredientId?: number | null
        displayName?: string | null
        amountTotal?: number | null
        unit?: string | null
      }
      const unit = canonicalizeUnit(rawUnit)
      const normDisplay = displayName?.trim().toLowerCase() ?? ''
      const matchesRow = (row: GroceryItem) => {
        if (ingredientId !== null) return row.ingredientId === ingredientId
        return row.ingredientId === null && normDisplay.length > 0 && row.name.trim().toLowerCase() === normDisplay
      }

      // If an active needed row already exists in items, no-op (prevents duplicates)
      if (list.items.some((row) => row.status === 'needed' && matchesRow(row))) {
        return list
      }

      // If a matching row is currently in pantryCovered, promote it onto items
      const coveredList = list.pantryCovered ?? []
      const coveredIdx = coveredList.findIndex((row) => row.status === 'needed' && matchesRow(row))
      if (coveredIdx !== -1) {
        const promoted: GroceryItem = { ...coveredList[coveredIdx], pantryCovered: false }
        return {
          ...list,
          items: [...list.items, promoted],
          pantryCovered: coveredList.filter((_, idx) => idx !== coveredIdx),
        }
      }

      const master = ingredientId !== null ? ingredientMaster.find((i) => i.id === ingredientId) : undefined
      const newItem: GroceryItem = {
        id: tempId(op.opId),
        ingredientId,
        name: master?.name ?? displayName?.trim() ?? 'New item',
        // The cached ingredient master (/api/ingredients/all) is a lean
        // payload by design (§8.4a) and carries no brand, so an item added
        // offline shows none until the list round-trips. Honest null beats
        // a guess a shopper might act on in the aisle.
        preferredBrand: null,
        amountTotal,
        unit,
        quantities: amountTotal !== null || unit !== null ? [{ amount: amountTotal, unit }] : [],
        source: 'manual',
        // Best-effort — the server resolves store/aisle from the ingredient
        // master (workers/api/src/grocery/routing.ts); duplicating that
        // logic client-side isn't worth it for a temp row that gets
        // superseded by the real one on reconcileAfterFlush. Renders under
        // "Other" until then, same as an unresolvable item does server-side.
        store: master?.defaultStore ?? null,
        aisle: master && master.groceryLocation.length > 0 ? master.groceryLocation[0] : null,
        isSpecialtyStore: false,
        status: 'needed',
        skipReason: null,
        substitutedIngredientName: null,
        pantryStatus: null,
        sources: [],
      }
      return { ...list, items: [...list.items, newItem] }
    }

    case 'grocery.complete_trip':
      return { ...list, completedAt: op.clientTs }

    default:
      return list
  }
}

export function applyPlanOpOptimistically(plan: Plan, op: QueuedOpLike): Plan {
  switch (op.type) {
    case 'plan.move_entry': {
      const { entryId, assignedDate, slot } = op.payload as { entryId: number; assignedDate?: string | null; slot?: string | null }
      return {
        ...plan,
        entries: plan.entries.map((e): PlanEntry =>
          e.id === entryId
            ? { ...e, assignedDate: assignedDate !== undefined ? assignedDate : e.assignedDate, slot: (slot ?? e.slot) as PlanEntry['slot'] }
            : e,
        ),
      }
    }

    case 'plan.remove_entry': {
      const { entryId } = op.payload as { entryId: number }
      return { ...plan, entries: plan.entries.filter((e) => e.id !== entryId) }
    }

    case 'plan.set_status': {
      const { entryId, status } = op.payload as { entryId: number; status: string }
      return {
        ...plan,
        entries: plan.entries.map((e) => (e.id === entryId ? { ...e, status: status as PlanEntry['status'] } : e)),
      }
    }

    default:
      return plan
  }
}
