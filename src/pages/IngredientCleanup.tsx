import { useCallback, useEffect, useState } from 'react'
import {
  fetchCleanupQueue,
  fetchDuplicateIngredients,
  fetchPantry,
  OfflineError,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type CleanupGroup,
  type CleanupQueue,
  type DuplicateIngredientView,
  type DuplicateKind,
  type DuplicatePair,
  type DuplicateQueue,
  type IngredientSearchResult,
  type VagueIngredientGroup,
} from '../lib/api'
import { Link } from '../router'
import { IconRefresh } from '../components/BlendIcons'
import { splitCompoundText, suggestIngredientName } from '../lib/cleanupText'
import { STORES } from '../lib/stores'

/**
 * Phase 8 — docs/PROGRESS.md's "Held for Phase 8". The grocery list's
 * unsorted, no-store, no-aisle lines are 261 `recipe_ingredients` rows with
 * `ingredient_id IS NULL`, across 151 distinct `display_text` values — this
 * screen is the queue for working through them, reached from Settings.
 *
 * **How 151 things are presented, and why:** one request fetches every
 * group (`fetchCleanupQueue`); everything below is client-side. Groups
 * split into two sections on the server's own `confidence` field — "Ready
 * to link" (exact/alias/contained, a real suggestion, one tap) and "Needs a
 * decision" (ambiguous/none, needs the alternatives list or a search) — so
 * "151 things" reads as "34 quick ones, then 117", which is the honest
 * shape of the work. Each section shows 20 at a time with its own
 * "Show 20 more" — NOT infinite scroll, deliberately: this list mutates
 * under the thumb as items resolve, and a scroll-anchor jump on a phone
 * mid-decision is miserable.
 *
 * **Suggested-match-with-confirm — nothing auto-applies** (his explicit
 * choice). There is deliberately no "link all 34 suggested" bulk button:
 * one confirm covering 34 writes would defeat that choice just as much as
 * auto-applying would.
 *
 * A resolved group (linked or never-buy) does not disappear or reorder —
 * it collapses in place into an undo-able row, staying exactly where it
 * was in its section until an explicit "Refresh" reloads the queue from
 * the server (which will then simply omit it — the server excludes
 * anything with an existing rule). "Skip" is different in kind: local-only,
 * non-destructive, no op sent — it just hides the card for this browsing
 * session, so it's implemented as a client-side filter rather than
 * resolved state.
 */

/** How many cards each section reveals at a time. The button labels below
 * read from this, so changing it can never leave them lying. */
const BATCH_SIZE = 20

/**
 * Session 9 addendum — the last 26 groups.
 *
 * Sebastian worked the backlog from 151 down to 26 and then hit a wall the
 * queue could not get past: *"None of the remaining ones link to an
 * existing ingredient, they are new or combinations of two ingredients
 * (Ex. 'White vinegar and Thai chile flakes' is two ingredients)."*
 *
 * Every action above resolves text by pointing it at an ingredient that
 * already exists. Two more actions close the gap — create one, or split
 * into several — and both are undoable through the same
 * `ingredient.unlink_text` path the plain link already uses, so the
 * "every destructive action is undoable" convention holds without a new
 * mechanism.
 *
 * The proposed names come from `lib/cleanupText.ts`, which is deliberately
 * conservative: it strips quantities, units, parentheticals and prep notes,
 * and nothing else. Every proposal is editable before it is committed.
 */
type ResolvedState =
  | { kind: 'linked'; name: string }
  | { kind: 'neverBuy' }
  | { kind: 'created'; name: string }
  | { kind: 'split'; names: string[] }

/** Stable identity for a pair across renders — the server returns them
 * ordered, so the id pair is enough and does not need sorting. */
function pairKey(p: DuplicatePair): string {
  return `${p.a.ingredientId}-${p.b.ingredientId}`
}

/** One editable ingredient-to-be. `id` set means "link to this existing
 * row"; `id` null means "create it with these fields". */
interface DraftIngredient {
  key: string
  id: number | null
  name: string
  defaultStore: string | null
  aisle: string
  /**
   * `ingredients.ingredient_type` — the Pantry screen's category, added
   * 2026-09-14. Without it every ingredient created from this queue
   * landed with a NULL type, which `routes/pantry.ts` renders under
   * "Other" forever, and it also made a created row ineligible to ever be
   * a pantry snack (routes/plans.ts filters on `ingredient_type =
   * 'Snack'`). A field that is invisible at creation and awkward to fix
   * afterwards is exactly the kind of gap this whole screen exists to
   * close.
   */
  ingredientType: string
}

let draftKeySeq = 0
function draftFrom(name: string, id: number | null = null): DraftIngredient {
  draftKeySeq += 1
  return { key: `d${draftKeySeq}`, id, name, defaultStore: null, aisle: '', ingredientType: '' }
}

const FIELD_CLASS =
  'w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-base text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200'

/**
 * Name, store and aisle for one ingredient being created.
 *
 * Store and aisle are here rather than left for later on purpose: §6.9b's
 * whole diagnosis is that an unmatched line "has nothing to sort by", so
 * creating an ingredient with neither would resolve the queue entry while
 * leaving the grocery line exactly as unsorted as it was.
 */
function DraftFields({
  draft,
  onChange,
  onRemove,
  labelSuffix,
}: {
  draft: DraftIngredient
  onChange: (next: DraftIngredient) => void
  onRemove?: () => void
  labelSuffix: string
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <div className="flex items-start gap-2">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value, id: null })}
          placeholder="Ingredient name"
          aria-label={`Ingredient name — ${labelSuffix}`}
          className={FIELD_CLASS}
        />
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${draft.name || 'this part'} — ${labelSuffix}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-200"
          >
            ✕
          </button>
        )}
      </div>
      {draft.id === null && (
        <div className="flex flex-wrap gap-2">
          <select
            value={draft.defaultStore ?? ''}
            onChange={(e) => onChange({ ...draft, defaultStore: e.target.value || null })}
            aria-label={`Where we buy it — ${labelSuffix}`}
            className={`${FIELD_CLASS} min-h-11 flex-1`}
          >
            <option value="">No usual store</option>
            {STORES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={draft.aisle}
            onChange={(e) => onChange({ ...draft, aisle: e.target.value })}
            placeholder="Aisle (optional)"
            aria-label={`Aisle — ${labelSuffix}`}
            className={`${FIELD_CLASS} min-h-11 flex-1`}
          />
          {/* Free text with suggestions, matching IngredientEditor's own
              Category field rather than a fixed list: the categories are
              whatever the imported data already uses, and a closed list
              would make a genuinely new one impossible to add here. */}
          <input
            type="text"
            list="cleanup-category-suggestions"
            value={draft.ingredientType}
            onChange={(e) => onChange({ ...draft, ingredientType: e.target.value })}
            placeholder="Pantry category (optional)"
            aria-label={`Pantry category — ${labelSuffix}`}
            className={`${FIELD_CLASS} min-h-11 flex-1`}
          />
        </div>
      )}
      {draft.id !== null && <p className="text-xs text-neutral-700">Links to the existing “{draft.name}”.</p>}
    </div>
  )
}

/**
 * Near-duplicate ingredient MASTER rows, and the merge that fixes them.
 *
 * DIFFERENT PROBLEM FROM THE QUEUE ABOVE, which links unmatched recipe
 * TEXT to a record. This compares records to each other. It exists now
 * because both members of the household can create an ingredient — from
 * Quick-add, from the recipe editor, and from this screen's own "Create as
 * new" — so duplicates arrive one at a time, and `ingredient.merge` was
 * only ever reachable from IngredientDetailModal, mounted from Grocery and
 * RecipeDetail. Nothing in the app would ever have shown you two similar
 * rows side by side.
 *
 * TWO-STEP CONFIRM, ALWAYS, INCLUDING FOR AN IDENTICAL PAIR. The merge is
 * a hard DELETE of the source row with no undo (D-27; D-28 covers why its
 * writes are exempt from last-write-wins). The direction is pre-chosen —
 * the more-used row survives, since that is the one the recipes point at —
 * but it is stated in the confirm rather than assumed, and "the other way"
 * is one tap away.
 */
function DuplicatePairCard({
  pair,
  merged,
  dismissed,
  busy,
  onMerge,
  onDismiss,
  onUndoDismiss,
}: {
  pair: DuplicatePair
  merged: boolean
  dismissed: boolean
  busy: boolean
  onMerge: (keep: DuplicateIngredientView, drop: DuplicateIngredientView) => void
  onDismiss: () => void
  onUndoDismiss: () => void
}) {
  const [confirming, setConfirming] = useState<{ keep: DuplicateIngredientView; drop: DuplicateIngredientView } | null>(null)

  const KIND_LABEL: Record<DuplicateKind, string> = {
    identical: 'Same name',
    contained: 'Same thing, one is more specific',
    synonym: 'Culinary synonym',
    typo: 'Possible typo',
  }

  if (merged) {
    return (
      <li className="rounded-xl border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-sm font-medium text-neutral-700">Merged into “{pair.a.name}”.</p>
      </li>
    )
  }

  if (dismissed) {
    return (
      <li className="flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-sm font-medium text-neutral-700">Kept both “{pair.a.name}” and “{pair.b.name}”.</p>
        <button
          type="button"
          disabled={busy}
          onClick={onUndoDismiss}
          className="rounded-lg px-2 py-1 text-xs font-medium text-accent-800 hover:underline disabled:opacity-50"
        >
          Undo
        </button>
      </li>
    )
  }

  const use = (i: DuplicateIngredientView) => `${i.usageCount} recipe${i.usageCount === 1 ? '' : 's'}`

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-0 p-3">
      <span className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">{KIND_LABEL[pair.kind].toUpperCase()}</span>
      <div className="flex flex-col gap-1">
        {[pair.a, pair.b].map((i) => (
          <Link
            key={i.ingredientId}
            to={`/ingredients/${i.ingredientId}/edit`}
            className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-neutral-50 px-3 py-2 hover:bg-neutral-100"
          >
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-800">{i.name}</span>
            <span className="shrink-0 text-xs font-semibold text-neutral-600">
              {use(i)}
              {i.ingredientType ? ` · ${i.ingredientType}` : ''}
            </span>
          </Link>
        ))}
      </div>

      {confirming === null ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirming({ keep: pair.a, drop: pair.b })}
            className="inline-flex min-h-11 items-center rounded-full bg-neutral-200 px-3.5 text-xs font-bold text-neutral-900 hover:bg-neutral-300 disabled:opacity-50"
          >
            Merge into “{pair.a.name}”
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirming({ keep: pair.b, drop: pair.a })}
            className="inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            The other way
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDismiss}
            className="inline-flex min-h-11 items-center rounded-full border border-neutral-300 px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            Keep both (Not a duplicate)
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg bg-accent-50 p-3">
          <p className="text-xs leading-[1.5] font-semibold text-accent-900">
            “{confirming.drop.name}” will be deleted and its {use(confirming.drop)} moved onto “{confirming.keep.name}”. This
            cannot be undone.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onMerge(confirming.keep, confirming.drop)}
              className="inline-flex min-h-11 items-center rounded-full bg-accent-700 px-3.5 text-xs font-bold text-white hover:bg-accent-800 disabled:opacity-50"
            >
              Yes, merge them
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * A vague ingredient row and the specific rows it might really be.
 *
 * SHAPED AS A QUESTION, not a claim. `DuplicatePairCard` above says "these
 * two look like the same thing"; this says "this one is vague — is it one
 * of these?", because that is the shape the real mess takes. The Notion
 * import left catch-all rows (`Vinegar`, `Flour`, `Steak`, `Tofu`,
 * `Wings`) sitting beside their specific siblings, and the answer is a
 * pick from a list rather than a yes/no.
 *
 * The copy deliberately does NOT assert a duplicate. Some of these are
 * real distinctions that survive the detection rule — "Salami" beside
 * "Dominican Salami" is a genuine difference, and the one recipe using
 * plain Salami is an Italian sandwich. Presenting them as confirmed
 * duplicates would train the habit of merging without reading, and the
 * merge is a hard delete with no undo (D-27).
 */
function VagueIngredientCard({
  group,
  merged,
  dismissed,
  busy,
  onMerge,
  onDismiss,
  onUndoDismiss,
}: {
  group: VagueIngredientGroup
  merged: boolean
  dismissed: boolean
  busy: boolean
  onMerge: (keep: DuplicateIngredientView, drop: DuplicateIngredientView) => void
  onDismiss: () => void
  onUndoDismiss: () => void
}) {
  const [confirming, setConfirming] = useState<DuplicateIngredientView | null>(null)
  const use = (n: number) => `${n} recipe${n === 1 ? '' : 's'}`

  if (merged) {
    return (
      <li className="rounded-xl border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-sm font-medium text-neutral-700">“{group.ingredient.name}” merged away.</p>
      </li>
    )
  }

  if (dismissed) {
    return (
      <li className="flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-sm font-medium text-neutral-700">Kept “{group.ingredient.name}” as distinct.</p>
        <button
          type="button"
          disabled={busy}
          onClick={onUndoDismiss}
          className="rounded-lg px-2 py-1 text-xs font-medium text-accent-800 hover:underline disabled:opacity-50"
        >
          Undo
        </button>
      </li>
    )
  }

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-0 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <Link to={`/ingredients/${group.ingredient.ingredientId}/edit`} className="text-sm font-medium text-neutral-800 hover:underline">
          {group.ingredient.name}
        </Link>
        <span className="shrink-0 text-xs font-semibold text-neutral-600">{use(group.ingredient.usageCount)}</span>
      </div>
      <p className="text-xs leading-[1.5] text-neutral-600">
        {group.ingredient.usageCount === 0
          ? 'Nothing uses this. It may be a leftover for one of these:'
          : 'Vague next to these. If it really means one of them, merge it in:'}
      </p>

      <ul className="flex flex-col gap-1">
        {group.candidates.map((c) => (
          <li key={c.ingredientId}>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(c)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-left hover:bg-accent-50 disabled:opacity-50"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-800">{c.name}</span>
              <span className="shrink-0 text-xs font-semibold text-neutral-600">{use(c.usageCount)}</span>
            </button>
          </li>
        ))}
      </ul>

      {confirming === null && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onDismiss}
            className="inline-flex min-h-11 items-center rounded-full border border-neutral-300 px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            Keep both (Not a duplicate)
          </button>
        </div>
      )}

      {confirming !== null && (
        <div className="flex flex-col gap-2 rounded-lg bg-accent-50 p-3">
          <p className="text-xs leading-[1.5] font-semibold text-accent-900">
            “{group.ingredient.name}” will be deleted and its {use(group.ingredient.usageCount)} moved onto “
            {confirming.name}”. This cannot be undone.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onMerge(confirming, group.ingredient)}
              className="inline-flex min-h-11 items-center rounded-full bg-accent-700 px-3.5 text-xs font-bold text-white hover:bg-accent-800 disabled:opacity-50"
            >
              Yes, merge them
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function GroupCard({
  group,
  resolved,
  onLink,
  onUnlink,
  onNeverBuy,
  onUndoNeverBuy,
  onSkip,
  onCreate,
  onSplit,
}: {
  group: CleanupGroup
  resolved: ResolvedState | undefined
  onLink: (group: CleanupGroup, ingredientId: number, name: string) => Promise<void>
  onUnlink: (group: CleanupGroup) => Promise<void>
  onNeverBuy: (group: CleanupGroup) => Promise<void>
  onUndoNeverBuy: (group: CleanupGroup) => Promise<void>
  onSkip: (group: CleanupGroup) => void
  onCreate: (group: CleanupGroup, draft: DraftIngredient) => Promise<void>
  onSplit: (group: CleanupGroup, drafts: DraftIngredient[]) => Promise<void>
}) {
  const hasSuggestion = group.suggestion !== null
  const [choosingAlt, setChoosingAlt] = useState(false)
  const [mode, setMode] = useState<'actions' | 'create' | 'split'>('actions')
  const [createDraft, setCreateDraft] = useState<DraftIngredient | null>(null)
  const [splitDrafts, setSplitDrafts] = useState<DraftIngredient[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [busy, setBusy] = useState(false)
  const [undoing, setUndoing] = useState(false)

  useEffect(() => {
    if (query.trim().length < 3) {
      setResults([])
      return
    }
    let cancelled = false
    searchIngredients(query).then((r) => {
      if (!cancelled) setResults(r)
    })
    return () => {
      cancelled = true
    }
  }, [query])

  async function link(ingredientId: number, name: string) {
    setBusy(true)
    await onLink(group, ingredientId, name)
    setBusy(false)
  }

  async function neverBuy() {
    setBusy(true)
    await onNeverBuy(group)
    setBusy(false)
  }

  async function undo() {
    setUndoing(true)
    // `created` and `split` both write an ingredient_text_rules row through
    // the same path a plain link does, so the same op reverses all three.
    if (resolved?.kind === 'neverBuy') await onUndoNeverBuy(group)
    else await onUnlink(group)
    setUndoing(false)
  }

  function startCreate() {
    setCreateDraft(draftFrom(suggestIngredientName(group.sampleText)))
    setMode('create')
  }

  function startSplit() {
    const guessed = splitCompoundText(group.sampleText)
    // Always at least two rows: the point of this mode is that the line
    // names more than one thing, so an empty second slot is the prompt.
    const drafts = (guessed.length >= 2 ? guessed : [guessed[0] ?? '', '']).map((n) => draftFrom(n))
    setSplitDrafts(drafts)
    setMode('split')
  }

  async function commitCreate() {
    if (createDraft === null || createDraft.name.trim() === '') return
    setBusy(true)
    await onCreate(group, createDraft)
    setBusy(false)
  }

  async function commitSplit() {
    const usable = splitDrafts.filter((d) => d.name.trim() !== '')
    if (usable.length < 2) return
    setBusy(true)
    await onSplit(group, usable)
    setBusy(false)
  }

  if (resolved) {
    const label =
      resolved.kind === 'linked'
        ? `Linked to ${resolved.name}`
        : resolved.kind === 'created'
          ? `Created ${resolved.name}`
          : resolved.kind === 'split'
            ? `Split into ${resolved.names.join(' + ')}`
            : "Won't buy"
    return (
      <li className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-600">
        <span className="min-w-0 flex-1 truncate">
          {group.sampleText} · {label}
        </span>
        <button
          type="button"
          onClick={undo}
          disabled={undoing}
          aria-label={`Undo — ${label} — ${group.sampleText}`}
          className="shrink-0 rounded-full px-3 py-2.5 text-xs font-medium text-accent-800 hover:bg-accent-50 disabled:opacity-50"
        >
          Undo
        </button>
      </li>
    )
  }

  const extra = group.lineCount - group.recipes.length
  const recipeNames = group.recipes.map((r) => r.title).join(', ')
  const showChooser = choosingAlt || !hasSuggestion

  return (
    <li className="flex flex-col gap-2.5 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
      <div>
        <p className="text-sm font-medium text-neutral-800">{group.sampleText}</p>
        <p className="text-xs text-neutral-600">
          In {group.lineCount} recipe{group.lineCount === 1 ? '' : 's'}
          {group.recipes.length > 0 && (
            <>
              {' · '}
              {recipeNames}
              {extra > 0 && `, +${extra}`}
            </>
          )}
        </p>
      </div>

      {mode === 'create' && createDraft !== null ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-neutral-700">Create this as a new ingredient</p>
          <DraftFields draft={createDraft} onChange={setCreateDraft} labelSuffix={group.sampleText} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || createDraft.name.trim() === ''}
              onClick={commitCreate}
              aria-label={`Create ${createDraft.name || 'ingredient'} — ${group.sampleText}`}
              className="rounded-full bg-accent-700 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-accent-800 disabled:opacity-50"
            >
              Create it
            </button>
            <button
              type="button"
              onClick={() => setMode('actions')}
              className="rounded-full px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : mode === 'split' ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-neutral-700">
            One line, several ingredients. Edit each — amounts are copied across, never divided.
          </p>
          {splitDrafts.map((d, i) => (
            <DraftFields
              key={d.key}
              draft={d}
              labelSuffix={`part ${i + 1} of ${group.sampleText}`}
              onChange={(next) => setSplitDrafts((prev) => prev.map((p) => (p.key === d.key ? next : p)))}
              onRemove={
                splitDrafts.length > 2 ? () => setSplitDrafts((prev) => prev.filter((p) => p.key !== d.key)) : undefined
              }
            />
          ))}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSplitDrafts((prev) => [...prev, draftFrom('')])}
              aria-label={`Add another part — ${group.sampleText}`}
              className="rounded-full border border-neutral-300 px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
            >
              Add another
            </button>
            <button
              type="button"
              disabled={busy || splitDrafts.filter((d) => d.name.trim() !== '').length < 2}
              onClick={commitSplit}
              aria-label={`Split — ${group.sampleText}`}
              className="rounded-full bg-accent-700 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-accent-800 disabled:opacity-50"
            >
              Split it
            </button>
            <button
              type="button"
              onClick={() => setMode('actions')}
              className="rounded-full px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : !showChooser && group.suggestion ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => link(group.suggestion!.id, group.suggestion!.name)}
            aria-label={`Link to ${group.suggestion.name} — ${group.sampleText}`}
            className="rounded-full bg-accent-700 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-accent-800 disabled:opacity-50"
          >
            Link to {group.suggestion.name}
          </button>
          <button
            type="button"
            onClick={() => setChoosingAlt(true)}
            aria-label={`Choose another ingredient — ${group.sampleText}`}
            className="rounded-full border border-neutral-300 px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            Choose another
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={neverBuy}
            aria-label={`Never buy — ${group.sampleText}`}
            className="rounded-full border border-accent-300 px-3.5 py-2.5 text-xs font-medium text-accent-800 hover:bg-accent-50 disabled:opacity-50"
          >
            Never buy
          </button>
          <button
            type="button"
            onClick={startCreate}
            aria-label={`Create as a new ingredient — ${group.sampleText}`}
            className="rounded-full border border-sage-300 px-3.5 py-2.5 text-xs font-medium text-sage-900 hover:bg-sage-50"
          >
            Create as new
          </button>
          <button
            type="button"
            onClick={startSplit}
            aria-label={`This is two ingredients — ${group.sampleText}`}
            className="rounded-full border border-sage-300 px-3.5 py-2.5 text-xs font-medium text-sage-900 hover:bg-sage-50"
          >
            This is two ingredients
          </button>
          <button
            type="button"
            onClick={() => onSkip(group)}
            aria-label={`Skip for now — ${group.sampleText}`}
            className="rounded-full px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
          >
            Skip
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {group.alternatives.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {group.alternatives.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  disabled={busy}
                  onClick={() => link(alt.id, alt.name)}
                  aria-label={`Link to ${alt.name} — ${group.sampleText}`}
                  className="rounded-full bg-neutral-100 px-3 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-200 disabled:opacity-50"
                >
                  {alt.name}
                </button>
              ))}
            </div>
          )}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search for an ingredient…"
            aria-label={`Search for an ingredient to link — ${group.sampleText}`}
            className="w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-sm text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
          {query.trim().length > 0 && query.trim().length < 3 && (
            <p className="text-xs text-neutral-600">Keep typing…</p>
          )}
          {results.length > 0 && (
            <ul className="flex flex-col divide-y divide-neutral-100">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => link(r.id, r.name)}
                    className="block w-full py-2 text-left text-sm text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                  >
                    {r.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            {hasSuggestion && (
              <button
                type="button"
                onClick={() => setChoosingAlt(false)}
                className="rounded-full px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Back
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={neverBuy}
              aria-label={`Never buy — ${group.sampleText}`}
              className="rounded-full border border-accent-300 px-3.5 py-2.5 text-xs font-medium text-accent-800 hover:bg-accent-50 disabled:opacity-50"
            >
              Never buy
            </button>
            <button
              type="button"
              onClick={startCreate}
              aria-label={`Create as a new ingredient — ${group.sampleText}`}
              className="rounded-full border border-sage-300 px-3.5 py-2.5 text-xs font-medium text-sage-900 hover:bg-sage-50"
            >
              Create as new
            </button>
            <button
              type="button"
              onClick={startSplit}
              aria-label={`This is two ingredients — ${group.sampleText}`}
              className="rounded-full border border-sage-300 px-3.5 py-2.5 text-xs font-medium text-sage-900 hover:bg-sage-50"
            >
              This is two ingredients
            </button>
            <button
              type="button"
              onClick={() => onSkip(group)}
              aria-label={`Skip for now — ${group.sampleText}`}
              className="rounded-full px-3.5 py-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Skip
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

export function IngredientCleanup({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [queue, setQueue] = useState<CleanupQueue | undefined>(undefined)
  // Its own request and its own failure mode: a duplicates outage must not
  // take the unmatched-text queue (the screen's main job) with it, so this
  // stays out of `load`'s catch chain and degrades to "no section".
  const [duplicates, setDuplicates] = useState<DuplicateQueue | null>(null)
  const [mergedPairs, setMergedPairs] = useState<Set<string>>(new Set())
  /** Vague rows merged away this sitting, keyed by ingredient id — the
   * pair key doesn't apply here since a group has many candidates. */
  const [mergedVague, setMergedVague] = useState<Set<number>>(new Set())
  const [dismissedPairs, setDismissedPairs] = useState<Set<string>>(new Set())
  const [dismissedVague, setDismissedVague] = useState<Set<number>>(new Set())
  const [mergeBusy, setMergeBusy] = useState(false)
  const [dupVisible, setDupVisible] = useState(BATCH_SIZE)
  const [vagueVisible, setVagueVisible] = useState(BATCH_SIZE)
  // The real category vocabulary, taken from what the pantry already uses
  // rather than a hardcoded list — same source as IngredientEditor's own
  // Category field, so the two can't drift into two vocabularies.
  const [categorySuggestions, setCategorySuggestions] = useState<string[]>([])
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState(false)
  // Keyed by normalizedText — a group resolved (linked or never-buy) stays
  // in place as a collapsed row rather than disappearing, until Refresh.
  const [resolved, setResolved] = useState<Record<string, ResolvedState>>({})
  // Skip is local-only and non-destructive (no op) — a plain client filter.
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [readyVisible, setReadyVisible] = useState(BATCH_SIZE)
  const [decisionVisible, setDecisionVisible] = useState(BATCH_SIZE)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(() => {
    setOffline(false)
    setError(false)
    setResolved({})
    setSkipped(new Set())
    setReadyVisible(BATCH_SIZE)
    setDecisionVisible(BATCH_SIZE)
    setDupVisible(BATCH_SIZE)
    setMergedPairs(new Set())
    setMergedVague(new Set())
    setDismissedPairs(new Set())
    setDismissedVague(new Set())
    setVagueVisible(BATCH_SIZE)
    setRefreshing(true)
    fetchDuplicateIngredients()
      .then(setDuplicates)
      .catch(() => setDuplicates(null))
    fetchPantry()
      .then((p) => setCategorySuggestions(p.categories.map((c) => c.name)))
      .catch(() => setCategorySuggestions([]))
    fetchCleanupQueue()
      .then(setQueue)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError(true)
      })
      .finally(() => setRefreshing(false))
  }, [onUnauthorized])

  useEffect(load, [load])

  async function handleLink(group: CleanupGroup, ingredientId: number, name: string) {
    const ok = await submitOp('ingredient.link_text', {
      normalizedText: group.normalizedText,
      sampleText: group.sampleText,
      ingredientId,
    })
    if (ok) setResolved((prev) => ({ ...prev, [group.normalizedText]: { kind: 'linked', name } }))
  }

  async function handleUnlink(group: CleanupGroup) {
    const ok = await submitOp('ingredient.unlink_text', { normalizedText: group.normalizedText })
    if (ok) {
      setResolved((prev) => {
        const next = { ...prev }
        delete next[group.normalizedText]
        return next
      })
    }
  }

  async function handleNeverBuy(group: CleanupGroup) {
    const ok = await submitOp('text.set_never_purchase', {
      normalizedText: group.normalizedText,
      sampleText: group.sampleText,
      neverPurchase: true,
    })
    if (ok) setResolved((prev) => ({ ...prev, [group.normalizedText]: { kind: 'neverBuy' } }))
  }

  async function handleUndoNeverBuy(group: CleanupGroup) {
    const ok = await submitOp('text.set_never_purchase', {
      normalizedText: group.normalizedText,
      sampleText: group.sampleText,
      neverPurchase: false,
    })
    if (ok) {
      setResolved((prev) => {
        const next = { ...prev }
        delete next[group.normalizedText]
        return next
      })
    }
  }

  function handleSkip(group: CleanupGroup) {
    setSkipped((prev) => new Set(prev).add(group.normalizedText))
  }

  /**
   * D-27/D-28: a hard delete with no undo, deliberately exempt from
   * last-write-wins. The pair is marked merged locally rather than
   * refetched — recomputing 76k comparisons after every merge would make
   * a run of them crawl, and the row it would return is gone anyway.
   */
  async function handleMerge(pair: DuplicatePair, keep: DuplicateIngredientView, drop: DuplicateIngredientView) {
    setMergeBusy(true)
    const ok = await submitOp('ingredient.merge', { sourceId: drop.ingredientId, targetId: keep.ingredientId })
    setMergeBusy(false)
    if (ok) setMergedPairs((prev) => new Set(prev).add(pairKey(pair)))
  }

  /** Same op and same irreversibility as `handleMerge`; tracked separately
   * only because a vague group is keyed by its own ingredient. */
  async function handleVagueMerge(keep: DuplicateIngredientView, drop: DuplicateIngredientView) {
    setMergeBusy(true)
    const ok = await submitOp('ingredient.merge', { sourceId: drop.ingredientId, targetId: keep.ingredientId })
    setMergeBusy(false)
    if (ok) setMergedVague((prev) => new Set(prev).add(drop.ingredientId))
  }

  async function handleDismissPair(pair: DuplicatePair) {
    setMergeBusy(true)
    const ok = await submitOp('ingredient.dismiss_duplicate', {
      sourceId: pair.a.ingredientId,
      targetId: pair.b.ingredientId,
    })
    setMergeBusy(false)
    if (ok) setDismissedPairs((prev) => new Set(prev).add(pairKey(pair)))
  }

  async function handleUndoDismissPair(pair: DuplicatePair) {
    setMergeBusy(true)
    const ok = await submitOp('ingredient.undismiss_duplicate', {
      sourceId: pair.a.ingredientId,
      targetId: pair.b.ingredientId,
    })
    setMergeBusy(false)
    if (ok) {
      setDismissedPairs((prev) => {
        const next = new Set(prev)
        next.delete(pairKey(pair))
        return next
      })
    }
  }

  async function handleDismissVague(group: VagueIngredientGroup) {
    setMergeBusy(true)
    let allOk = true
    for (const c of group.candidates) {
      const ok = await submitOp('ingredient.dismiss_duplicate', {
        sourceId: group.ingredient.ingredientId,
        targetId: c.ingredientId,
      })
      if (!ok) allOk = false
    }
    setMergeBusy(false)
    if (allOk) setDismissedVague((prev) => new Set(prev).add(group.ingredient.ingredientId))
  }

  async function handleUndoDismissVague(group: VagueIngredientGroup) {
    setMergeBusy(true)
    let allOk = true
    for (const c of group.candidates) {
      const ok = await submitOp('ingredient.undismiss_duplicate', {
        sourceId: group.ingredient.ingredientId,
        targetId: c.ingredientId,
      })
      if (!ok) allOk = false
    }
    setMergeBusy(false)
    if (allOk) {
      setDismissedVague((prev) => {
        const next = new Set(prev)
        next.delete(group.ingredient.ingredientId)
        return next
      })
    }
  }

  /** Aisle is a single free-text field here but `grocery_location` is a JSON
   * array — one aisle is the realistic case at creation time, and the full
   * chip editor lives on the ingredient editor screen. */
  function draftFields(draft: DraftIngredient) {
    return {
      name: draft.name.trim(),
      defaultStore: draft.defaultStore,
      groceryLocation: draft.aisle.trim() === '' ? [] : [draft.aisle.trim()],
      // Null rather than '' when blank: `ingredient_type` is nullable and
      // an empty string would be a third state meaning the same thing,
      // which routes/pantry.ts's `?? UNCATEGORIZED` would then miss.
      ingredientType: draft.ingredientType.trim() || null,
    }
  }

  async function handleCreate(group: CleanupGroup, draft: DraftIngredient) {
    const ok = await submitOp('ingredient.create_from_text', {
      normalizedText: group.normalizedText,
      sampleText: group.sampleText,
      ...draftFields(draft),
    })
    if (ok) setResolved((prev) => ({ ...prev, [group.normalizedText]: { kind: 'created', name: draft.name.trim() } }))
  }

  async function handleSplit(group: CleanupGroup, drafts: DraftIngredient[]) {
    const ok = await submitOp('ingredient.split_text', {
      normalizedText: group.normalizedText,
      sampleText: group.sampleText,
      // An existing ingredient is referenced by id; a new one carries its
      // fields. The server creates only the latter.
      targets: drafts.map((d) => (d.id !== null ? { ingredientId: d.id } : draftFields(d))),
    })
    if (ok) {
      setResolved((prev) => ({
        ...prev,
        [group.normalizedText]: { kind: 'split', names: drafts.map((d) => d.name.trim()) },
      }))
    }
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6 lg:pt-8 lg:pb-10">
        <p className="text-sm text-neutral-600">Ingredient cleanup needs a connection.</p>
        <p className="mt-2 text-sm text-neutral-600">Your grocery list still works offline.</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-700">Couldn't load the cleanup queue.</p>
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
  if (queue === undefined) {
    return <p className="p-6 text-center text-sm text-neutral-600">Loading…</p>
  }

  const readyGroups = queue.groups.filter(
    (g) => (g.confidence === 'exact' || g.confidence === 'alias' || g.confidence === 'synonym' || g.confidence === 'contained') && !skipped.has(g.normalizedText),
  )
  const decisionGroups = queue.groups.filter(
    (g) => (g.confidence === 'ambiguous' || g.confidence === 'none') && !skipped.has(g.normalizedText),
  )
  const visibleReady = readyGroups.slice(0, readyVisible)
  const visibleDecision = decisionGroups.slice(0, decisionVisible)

  const total = queue.totals.groups
  const sortedCount = Object.keys(resolved).length
  const dupPairs = (duplicates?.pairs ?? []).filter((p) => !mergedPairs.has(pairKey(p)))
  const vagueGroups: VagueIngredientGroup[] = (duplicates?.vague ?? []).filter((g) => !mergedVague.has(g.ingredient.ingredientId))
  const pct = total > 0 ? Math.round((sortedCount / total) * 100) : 0

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-4 pb-24 sm:px-6 lg:pt-8 lg:pb-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium text-neutral-800">Ingredient cleanup</h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={load}
            disabled={refreshing}
            aria-label="Refresh cleanup queue"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            <IconRefresh size={18} className={refreshing ? 'animate-spin text-accent-800' : ''} />
          </button>
          <Link to="/settings" className="inline-flex min-h-11 items-center text-sm font-medium text-accent-800 hover:underline">
            Settings
          </Link>
        </div>
      </div>

      {total === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
          <p className="text-sm font-medium text-neutral-800">All caught up</p>
          <p className="mt-1 text-sm text-neutral-600">
            Every recipe line is linked to an ingredient — the grocery list is fully sorted.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-0 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-neutral-800">
                {sortedCount} of {total} sorted out
              </p>
              <button type="button" onClick={load} className="shrink-0 rounded-lg px-2 py-2.5 text-xs font-medium text-accent-800 hover:underline">
                Refresh
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
              <div className="h-full rounded-full bg-accent-700" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-neutral-600">
              These are the recipe lines showing up on the grocery list with no store or aisle.
            </p>
          </div>

          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-neutral-800">Ready to link · {readyGroups.length}</h2>
            {readyGroups.length === 0 ? (
              <p className="text-sm text-neutral-600">Nothing here right now.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {visibleReady.map((g) => (
                  <GroupCard
                    key={g.normalizedText}
                    group={g}
                    resolved={resolved[g.normalizedText]}
                    onLink={handleLink}
                    onUnlink={handleUnlink}
                    onNeverBuy={handleNeverBuy}
                    onUndoNeverBuy={handleUndoNeverBuy}
                    onSkip={handleSkip}
                  onCreate={handleCreate}
                  onSplit={handleSplit}
                  />
                ))}
              </ul>
            )}
            {readyGroups.length > visibleReady.length && (
              <button
                type="button"
                onClick={() => setReadyVisible((n) => n + BATCH_SIZE)}
                className="self-center rounded-full border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
              >
                Show {BATCH_SIZE} more
              </button>
            )}
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-neutral-800">Needs a decision · {decisionGroups.length}</h2>
            {decisionGroups.length === 0 ? (
              <p className="text-sm text-neutral-600">Nothing here right now.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {visibleDecision.map((g) => (
                  <GroupCard
                    key={g.normalizedText}
                    group={g}
                    resolved={resolved[g.normalizedText]}
                    onLink={handleLink}
                    onUnlink={handleUnlink}
                    onNeverBuy={handleNeverBuy}
                    onUndoNeverBuy={handleUndoNeverBuy}
                    onSkip={handleSkip}
                  onCreate={handleCreate}
                  onSplit={handleSplit}
                  />
                ))}
              </ul>
            )}
            {decisionGroups.length > visibleDecision.length && (
              <button
                type="button"
                onClick={() => setDecisionVisible((n) => n + BATCH_SIZE)}
                className="self-center rounded-full border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
              >
                Show {BATCH_SIZE} more
              </button>
            )}
          </section>
        </>
      )}

      {dupPairs.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-medium text-neutral-800">Possible duplicates · {dupPairs.length}</h2>
            <p className="text-xs leading-[1.5] text-neutral-600">
              Two ingredient records that look like the same thing. Merging deletes one of them for good.
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {dupPairs.slice(0, dupVisible).map((pair) => (
              <DuplicatePairCard
                key={pairKey(pair)}
                pair={pair}
                merged={mergedPairs.has(pairKey(pair))}
                dismissed={dismissedPairs.has(pairKey(pair))}
                busy={mergeBusy}
                onMerge={(keep, drop) => handleMerge(pair, keep, drop)}
                onDismiss={() => handleDismissPair(pair)}
                onUndoDismiss={() => handleUndoDismissPair(pair)}
              />
            ))}
          </ul>
          {dupPairs.length > dupVisible && (
            <button
              type="button"
              onClick={() => setDupVisible((n) => n + BATCH_SIZE)}
              className="self-center rounded-full border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
            >
              Show {BATCH_SIZE} more
            </button>
          )}
          {duplicates?.truncated && (
            <p className="text-center text-xs text-neutral-600">
              Only the strongest matches are listed — more will appear as these are cleared.
            </p>
          )}
        </section>
      )}

      {vagueGroups.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-medium text-neutral-800">Vague ingredients · {vagueGroups.length}</h2>
            <p className="text-xs leading-[1.5] text-neutral-600">
              Generic rows sitting beside more specific ones. Some are real differences — check before merging.
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {vagueGroups.slice(0, vagueVisible).map((g) => (
              <VagueIngredientCard
                key={g.ingredient.ingredientId}
                group={g}
                merged={mergedVague.has(g.ingredient.ingredientId)}
                dismissed={dismissedVague.has(g.ingredient.ingredientId)}
                busy={mergeBusy}
                onMerge={handleVagueMerge}
                onDismiss={() => handleDismissVague(g)}
                onUndoDismiss={() => handleUndoDismissVague(g)}
              />
            ))}
          </ul>
          {vagueGroups.length > vagueVisible && (
            <button
              type="button"
              onClick={() => setVagueVisible((n) => n + BATCH_SIZE)}
              className="self-center rounded-full border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
            >
              Show {BATCH_SIZE} more
            </button>
          )}
        </section>
      )}

      <datalist id="cleanup-category-suggestions">
        {categorySuggestions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </div>
  )
}
