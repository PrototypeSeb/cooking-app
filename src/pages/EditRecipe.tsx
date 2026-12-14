/**
 * In-app recipe editing — the gap `AddRecipe.tsx`'s header comment names:
 * "changing a saved recipe is `recipe.update`, which has no UI yet." This
 * screen is that UI, plus the two write paths `recipe.update` never covered
 * (ingredients, steps) and a third added in the same pass (components —
 * PRD §6.8's "swap ingredients or components").
 *
 * Four independent ops, fired only for sections that actually changed:
 * - `recipe.update` — title/servings/cook time/cuisine/meal type/notes.
 *   Carries the server's own LWW guard already (see ops.ts).
 * - `recipe.replace_ingredients` / `recipe.replace_steps` /
 *   `recipe.replace_components` — full-list replace, no per-row LWW guard,
 *   same precedent as `rotation.reorder`. See create-recipe.ts's
 *   "recipe.replace_*" section header for the full reasoning.
 *
 * Steps are edited as plain text ONLY — no duration/passive/station
 * controls anywhere on this screen. `recipe.replace_steps` re-derives all
 * four §6.12b/D-21 timeline fields server-side via the same `parseSteps`
 * heuristic the importer uses, every save. Exposing those fields here would
 * mean either letting them drift from the text (the exact bug this file
 * exists to avoid) or re-implementing the parser client-side — CLAUDE.md's
 * "hide the machinery" either way.
 *
 * DESKTOP PASS (repairing the ~60-recipe ingredient-duplication backlog):
 * the ingredient list below `lg:` is a real 6-column CSS grid, not a
 * responsive reflow of the mobile card. They're two genuinely separate
 * render branches per row (`lg:hidden` / `hidden lg:grid`) sharing the same
 * `EditIngredientLine` state, because the two layouts group fields
 * differently (mobile: amount+unit+name+controls, then prep+group+optional,
 * then a full-width link-status line; desktop: six columns, one line, with
 * the link-status compressed into a chip and Optional folded into the
 * controls cluster) — no single DOM order works as both a flex-wrap mobile
 * card and a 6-column grid at once. Both branches share the SAME
 * `IngredientLinkPicker` instance per row (rendered once, positioned via
 * CSS: inline in mobile flow, an absolutely-positioned popover at `lg:`)
 * rather than one-per-branch, specifically to avoid mounting it twice —
 * two instances would double-fire `searchIngredients` on every keystroke.
 * `EditRecipe.test.tsx` was updated wherever this duplication means a field
 * now matches twice in jsdom (which doesn't evaluate `lg:` media queries,
 * so both branches are "present" to Testing Library even though only one
 * is visually shown) — see that file's comments at each touched test.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchIngredientMaster,
  fetchRecipeDetail,
  fetchRecipes,
  imageUrl,
  OfflineError,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type IngredientMasterItem,
  type IngredientSearchResult,
  type RecipeDetail as RecipeDetailType,
  type RecipeSummary,
} from '../lib/api'
import {
  findDuplicateIngredients,
  type DuplicateFinding,
  type PossibleLinkCandidate,
  type PossibleLinkFinding,
  type RedundantBlankFinding,
  type RepeatedUseFinding,
} from '../lib/duplicateIngredients'
import { parseAmountInput } from '../lib/format'
import { findSimilarMasterMatch } from '../../shared/ingredient-fuzzy'
import { CANONICAL_UNITS, canonicalizeUnit, titleCaseIngredientName } from '../../shared/ingredients'
import { navigate } from '../router'

export { parseAmountInput }

// Mirrors workers/api/src/import/allergens.ts's ALLERGENS exactly — the
// client has no endpoint that returns this list, and it changes rarely
// enough (D6 process, not user data) that duplicating it here beats adding
// a network round trip just to render nine checkboxes.
const ALLERGENS = ['peanuts', 'tree_nuts', 'milk', 'eggs', 'fish', 'shellfish', 'soy', 'wheat', 'sesame'] as const

// The 10-value taxonomy PRD §4.6 describes ("10 options, all 10 in use.
// Clean. Port as-is") — confirmed against production D1 2026-08-25: these
// exact 10 strings, nothing else, plus 3 recipes with `meal_type IS NULL`
// (Chicken Tikka Masala among them — the recipe that surfaced this gap:
// this screen had no control for the field at all, so a null meal type
// could never be fixed from the app). No endpoint returns this list either,
// same reasoning as ALLERGENS above. The `<select>` below also injects the
// recipe's OWN current value as an extra option first if it's ever
// something outside this list — never silently blank out a real value the
// taxonomy has since moved on from.
const MEAL_TYPES = ['Breakfast', 'Sandwich/Wrap', 'Pasta/Noodle', 'Soup', 'Salad', 'Bowl', 'Pizza', 'Main', 'Side', 'Dessert'] as const

let keySeq = 0
function nextKey(): string {
  keySeq += 1
  return `k${keySeq}`
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium tracking-wide text-neutral-600 uppercase">{label}</span>
      {children}
    </label>
  )
}

const inputClass =
  'w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-800 placeholder:text-neutral-600 focus:border-accent-500 focus:outline-none'
const smallInputClass =
  'w-full rounded-md border border-neutral-300 px-2 py-2 text-sm text-neutral-800 placeholder:text-neutral-600 focus:border-accent-500 focus:outline-none'

// `lg:` ingredient grid — shared by the column-header row and every desktop
// row so they can never drift out of alignment with each other.
const INGREDIENT_GRID_COLS = 'lg:grid-cols-[88px_104px_minmax(0,1.7fr)_minmax(0,1.4fr)_160px_auto]'

function move<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const target = index + dir
  if (target < 0 || target >= list.length) return list
  const next = [...list]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

/** Small up/down/remove control cluster reused by both the ingredient and step editors. */
function RowControls({
  onUp,
  onDown,
  onRemove,
  removeLabel,
}: {
  onUp: () => void
  onDown: () => void
  onRemove: () => void
  removeLabel: string
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button type="button" onClick={onUp} aria-label="Move up" className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 lg:h-9 lg:w-9">
        ↑
      </button>
      <button type="button" onClick={onDown} aria-label="Move down" className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 lg:h-9 lg:w-9">
        ↓
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-red-50 hover:text-red-600 lg:h-9 lg:w-9"
      >
        ✕
      </button>
    </div>
  )
}

// ── ingredients ─────────────────────────────────────────────────────────

interface EditIngredientLine {
  key: string
  ingredientId: number | null
  name: string
  amount: string
  unit: string
  prepNote: string
  group: string
  isOptional: boolean
  /** Non-null (possibly empty) means "create a new ingredient named `name`
   * with these allergens" — mutually exclusive with `ingredientId`. */
  newAllergens: string[] | null
}

function seedIngredientLines(ingredients: RecipeDetailType['ingredients']): EditIngredientLine[] {
  return ingredients.map((ing) => ({
    key: nextKey(),
    ingredientId: ing.ingredientId,
    name: ing.name,
    amount: ing.amount === null ? '' : String(ing.amount),
    unit: ing.unit ?? '',
    prepNote: ing.prepNote ?? '',
    group: ing.group ?? '',
    isOptional: ing.isOptional,
    newAllergens: null,
  }))
}

function blankIngredientLine(): EditIngredientLine {
  return { key: nextKey(), ingredientId: null, name: '', amount: '', unit: '', prepNote: '', group: '', isOptional: false, newAllergens: null }
}

const SEARCH_DEBOUNCE_MS = 200

/**
 * Inline search + "add as new" panel, opened to (re)link a row. Positioned
 * by the caller (`className`) — inline in mobile document flow, or an
 * absolutely-positioned popover at `lg:` (see IngredientEditRow). Only ever
 * one instance mounted per row regardless of breakpoint, so a single
 * `searchIngredients` debounce here is the only debounce that matters.
 */
function IngredientLinkPicker({
  masterIngredients,
  onPick,
  onCreateNew,
  onCancel,
  className = '',
}: {
  masterIngredients: IngredientMasterItem[]
  onPick: (id: number, name: string) => void
  onCreateNew: (name: string, allergens: string[]) => void
  onCancel: () => void
  className?: string
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [newAllergens, setNewAllergens] = useState<string[]>([])
  const [highlighted, setHighlighted] = useState(-1)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([])
      setHighlighted(-1)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      searchIngredients(query).then((r) => {
        if (!cancelled) {
          setResults(r)
          setHighlighted(-1)
        }
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  // Escape and click-outside both cancel — the picker is either an inline
  // panel shoving the mobile card down, or a popover at `lg:`; both should
  // close the same way.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel()
    }
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleInputKeyDown(e: React.KeyboardEvent) {
    if (results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlighted((h) => (h + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlighted((h) => (h <= 0 ? results.length - 1 : h - 1))
    } else if (e.key === 'Enter' && highlighted >= 0) {
      e.preventDefault()
      const r = results[highlighted]
      onPick(r.id, r.name)
    }
  }

  return (
    <div
      ref={rootRef}
      className={`z-20 mt-2 flex w-full flex-col gap-2 rounded-lg border border-accent-200 bg-accent-50 p-2.5 ${className}`}
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleInputKeyDown}
        placeholder="Search ingredients…"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls="ingredient-link-results"
        aria-activedescendant={highlighted >= 0 ? `ingredient-link-option-${highlighted}` : undefined}
        className={smallInputClass}
      />
      {results.length > 0 && (
        <div id="ingredient-link-results" role="listbox" className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-neutral-200 bg-neutral-0">
          {results.map((r, i) => (
            <button
              key={r.id}
              id={`ingredient-link-option-${i}`}
              type="button"
              role="option"
              aria-selected={i === highlighted}
              onMouseEnter={() => setHighlighted(i)}
              onClick={() => onPick(r.id, r.name)}
              className={`w-full px-3 py-2.5 text-left text-sm text-neutral-800 ${i === highlighted ? 'bg-accent-100' : 'hover:bg-neutral-50'} ${i > 0 ? 'border-t border-neutral-100' : ''}`}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      {query.trim().length >= 2 && (() => {
        const proposedTitle = titleCaseIngredientName(query.trim())
        const pool = masterIngredients.length > 0 ? masterIngredients : results
        const similar = findSimilarMasterMatch(proposedTitle, pool)
        return (
          <div className="flex flex-col gap-2 border-t border-accent-200 pt-2">
            {similar && (
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-accent-900">
                <span>
                  {similar.kind === 'exact'
                    ? `Already in your pantry as “${similar.item.name}” — pick it above instead.`
                    : `Similar to existing “${similar.item.name}” — use that instead?`}
                </span>
                <button
                  type="button"
                  onClick={() => onPick(similar.item.id, similar.item.name)}
                  className="font-semibold text-accent-800 underline hover:text-accent-700"
                >
                  Use {similar.item.name}
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => onCreateNew(proposedTitle, newAllergens)}
              className="self-start rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-2 text-xs text-neutral-700 hover:border-accent-400"
            >
              Add “{proposedTitle}” as a new ingredient
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              {ALLERGENS.map((a) => {
                const on = newAllergens.includes(a)
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setNewAllergens(on ? newAllergens.filter((x) => x !== a) : [...newAllergens, a])}
                    className={`rounded-full border px-2.5 py-2 text-xs ${on ? 'border-accent-400 bg-accent-100 text-accent-800' : 'border-neutral-300 text-neutral-600'}`}
                  >
                    {on ? '✓ ' : ''}Contains {a.replace('_', ' ')}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })()}
      <button type="button" onClick={onCancel} className="self-start py-2 text-xs text-neutral-600 hover:underline">
        Cancel
      </button>
    </div>
  )
}

function IngredientEditRow({
  line,
  masterIngredients,
  onChange,
  onUp,
  onDown,
  onRemove,
  highlighted,
}: {
  line: EditIngredientLine
  masterIngredients: IngredientMasterItem[]
  onChange: (line: EditIngredientLine) => void
  onUp: () => void
  onDown: () => void
  onRemove: () => void
  /** True when this row participates in an actionable duplicate finding
   * (redundant-blank or possible-link) — a subtle marker so the findings
   * panel above the list and the row itself visibly agree. */
  highlighted: boolean
}) {
  const [linking, setLinking] = useState(false)
  const [inlineSearching, setInlineSearching] = useState(false)
  const [inlineResults, setInlineResults] = useState<IngredientSearchResult[]>([])
  const linked = line.ingredientId !== null
  const pendingNew = line.newAllergens !== null
  const removeLabel = `Remove ${line.name || 'ingredient'}`

  useEffect(() => {
    if (linked || pendingNew || !inlineSearching || line.name.trim().length < 2) {
      setInlineResults([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      searchIngredients(line.name)
        .then((r) => {
          if (!cancelled) setInlineResults(r)
        })
        .catch(() => {
          if (!cancelled) setInlineResults([])
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [linked, pendingNew, inlineSearching, line.name])

  return (
    <div className="relative">
      {/* ── mobile card (`<lg`) ──────────────────────────────────────── */}
      <div
        className={`flex flex-col gap-2 rounded-lg border p-3 lg:hidden ${
          highlighted ? 'border-neutral-200 border-l-4 border-l-accent-400 bg-accent-50/50' : 'border-neutral-200'
        }`}
      >
        <div className="flex items-start gap-2">
          <div className="w-16 shrink-0">
            <input value={line.amount} onChange={(e) => onChange({ ...line, amount: e.target.value })} inputMode="decimal" placeholder="Amt" className={smallInputClass} />
          </div>
          <div className="w-20 shrink-0">
            <input list="canonical-unit-options" value={line.unit} onChange={(e) => onChange({ ...line, unit: e.target.value })} placeholder="Unit" className={smallInputClass} />
          </div>
          <div className="min-w-0 flex-1">
            {linked ? (
              <div className="flex h-full min-h-9 items-center text-sm text-neutral-800">{line.name}</div>
            ) : (
              <input
                value={line.name}
                onChange={(e) => {
                  onChange({ ...line, name: e.target.value })
                  setInlineSearching(true)
                }}
                placeholder="Ingredient name"
                className={smallInputClass}
              />
            )}
          </div>
          <RowControls onUp={onUp} onDown={onDown} onRemove={onRemove} removeLabel={removeLabel} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={line.prepNote}
            onChange={(e) => onChange({ ...line, prepNote: e.target.value })}
            placeholder="Prep note (e.g. finely diced)"
            className={`${smallInputClass} min-w-0 flex-1`}
          />
          <input
            value={line.group}
            onChange={(e) => onChange({ ...line, group: e.target.value })}
            placeholder="Group (e.g. For the sauce)"
            className={`${smallInputClass} min-w-0 flex-1`}
          />
          <label className="flex min-h-11 shrink-0 items-center gap-1.5 px-1 text-xs text-neutral-600 lg:min-h-0 lg:px-0">
            <input type="checkbox" checked={line.isOptional} onChange={(e) => onChange({ ...line, isOptional: e.target.checked })} className="h-5 w-5 lg:h-4 lg:w-4" />
            Optional
          </label>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {linked && (
            <>
              <span className="text-neutral-600">Linked ingredient</span>
              <button type="button" onClick={() => setLinking(true)} className="flex min-h-11 items-center text-accent-800 hover:underline lg:min-h-0">
                Change link
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...line, ingredientId: null, newAllergens: null })}
                className="flex min-h-11 items-center text-neutral-600 hover:underline lg:min-h-0"
              >
                Unlink (keep as typed text)
              </button>
            </>
          )}
          {!linked && pendingNew && <span className="text-accent-700">New ingredient — will be added</span>}
          {!linked && !pendingNew && (
            <>
              <span className="text-neutral-600">Not linked — saved as plain text</span>
              <button type="button" onClick={() => setLinking(true)} className="flex min-h-11 items-center text-accent-800 hover:underline lg:min-h-0">
                Link…
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── desktop grid row (`lg:`) ─────────────────────────────────── */}
      <div
        className={`hidden lg:grid lg:items-center lg:gap-3 lg:border-b lg:py-2 ${INGREDIENT_GRID_COLS} lg:hover:bg-neutral-50 ${
          highlighted ? 'border-neutral-200 border-l-4 border-l-accent-400 bg-accent-50/40 lg:pl-2' : 'border-neutral-200'
        }`}
      >
        <input value={line.amount} onChange={(e) => onChange({ ...line, amount: e.target.value })} inputMode="decimal" placeholder="Amt" className={smallInputClass} />
        <input list="canonical-unit-options" value={line.unit} onChange={(e) => onChange({ ...line, unit: e.target.value })} placeholder="Unit" className={smallInputClass} />

        <div className="flex min-w-0 flex-col gap-0.5">
          {linked ? (
            <span className="truncate text-sm text-neutral-800">{line.name}</span>
          ) : (
            <input
              value={line.name}
              onChange={(e) => {
                onChange({ ...line, name: e.target.value })
                setInlineSearching(true)
              }}
              placeholder="Ingredient name"
              className={smallInputClass}
            />
          )}
          <div className="flex items-center gap-1.5 text-[11px]">
            {linked && (
              <>
                <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-neutral-600">Linked</span>
                <button type="button" onClick={() => setLinking(true)} className="text-accent-800 hover:underline">
                  Change link
                </button>
                <button type="button" onClick={() => onChange({ ...line, ingredientId: null, newAllergens: null })} className="text-neutral-600 hover:underline">
                  Unlink
                </button>
              </>
            )}
            {!linked && pendingNew && <span className="rounded-full bg-accent-100 px-1.5 py-0.5 text-accent-800">New ingredient</span>}
            {!linked && !pendingNew && (
              <>
                <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-neutral-600">Not linked</span>
                <button type="button" onClick={() => setLinking(true)} className="text-accent-800 hover:underline">
                  Link…
                </button>
              </>
            )}
          </div>
        </div>

        <input
          value={line.prepNote}
          onChange={(e) => onChange({ ...line, prepNote: e.target.value })}
          placeholder="Prep note"
          className={smallInputClass}
        />
        <input value={line.group} onChange={(e) => onChange({ ...line, group: e.target.value })} placeholder="Group" className={smallInputClass} />

        <div className="flex shrink-0 items-center gap-2">
          <RowControls onUp={onUp} onDown={onDown} onRemove={onRemove} removeLabel={removeLabel} />
          <label className="flex shrink-0 items-center gap-1 text-[11px] text-neutral-600">
            <input type="checkbox" checked={line.isOptional} onChange={(e) => onChange({ ...line, isOptional: e.target.checked })} className="h-3.5 w-3.5" />
            Optional
          </label>
        </div>
      </div>

      {/* Single shared instance — mounted once regardless of which
          breakpoint's "Link…"/"Change link" button opened it, so it never
          double-fires `searchIngredients`. Inline in mobile document flow;
          an absolutely-positioned popover at `lg:`, anchored under this
          row (top:100% resolves against the outer `relative` wrapper,
          whose rendered height at `lg:` is just the desktop row's ~44px
          since the mobile card is `display:none` there). */}
      {!linking && inlineSearching && inlineResults.length > 0 && (
        <div className="z-20 mt-1 flex w-full flex-col gap-1 rounded-lg border border-accent-200 bg-neutral-0 p-2 shadow-sm lg:absolute lg:top-full lg:left-[216px] lg:w-[420px] lg:shadow-lg">
          <div className="flex items-center justify-between px-1 text-[11px] font-medium text-neutral-600">
            <span>Link to existing ingredient:</span>
            <button type="button" onClick={() => setInlineSearching(false)} className="text-neutral-500 hover:underline">
              Dismiss
            </button>
          </div>
          <div className="flex max-h-40 flex-col divide-y divide-neutral-100 overflow-y-auto">
            {inlineResults.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  onChange({ ...line, ingredientId: r.id, name: r.name, newAllergens: null })
                  setInlineSearching(false)
                  setInlineResults([])
                }}
                className="w-full px-2.5 py-2 text-left text-xs font-medium text-neutral-800 hover:bg-accent-50"
              >
                {r.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {linking && (
        <IngredientLinkPicker
          masterIngredients={masterIngredients}
          className="lg:absolute lg:top-full lg:left-[216px] lg:mt-1 lg:w-[420px] lg:shadow-lg"
          onPick={(id, name) => {
            onChange({ ...line, ingredientId: id, name, newAllergens: null })
            setLinking(false)
          }}
          onCreateNew={(name, allergens) => {
            onChange({ ...line, ingredientId: null, name, newAllergens: allergens })
            setLinking(false)
          }}
          onCancel={() => setLinking(false)}
        />
      )}
    </div>
  )
}

// ── steps ───────────────────────────────────────────────────────────────

interface EditStepLine {
  key: string
  text: string
}

function seedStepLines(steps: RecipeDetailType['steps']): EditStepLine[] {
  const lines: EditStepLine[] = []
  let lastPartLabel: string | null = null
  for (const s of steps) {
    const partLabel = s.partLabel ?? null
    if (partLabel !== null && partLabel !== lastPartLabel) {
      lines.push({ key: nextKey(), text: `${partLabel}:` })
    }
    lastPartLabel = partLabel
    lines.push({ key: nextKey(), text: s.text })
  }
  return lines
}

// ── components ("Requires") ───────────────────────────────────────────

interface EditComponentLine {
  componentRecipeId: number
  slug: string
  title: string
  heroImageKey: string | null
  isRequired: boolean
}

function ComponentPicker({
  candidates,
  excludeIds,
  onPick,
  onCancel,
}: {
  candidates: RecipeSummary[]
  excludeIds: Set<number>
  onPick: (r: RecipeSummary) => void
  onCancel: () => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const results = candidates.filter((r) => !excludeIds.has(r.id) && (q.length === 0 || r.title.toLowerCase().includes(q))).slice(0, 20)

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border border-accent-200 bg-accent-50 p-2.5">
      <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search components…" className={smallInputClass} />
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {results.length === 0 && <p className="px-1 py-2 text-xs text-neutral-600">No matches.</p>}
        {results.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onPick(r)}
            className="flex items-center gap-2 rounded-md px-1.5 py-2 text-left text-sm text-neutral-800 hover:bg-accent-100"
          >
            <div className="h-8 w-8 shrink-0 overflow-hidden rounded bg-neutral-100">
              {r.heroImageKey && <img src={imageUrl(r.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
            </div>
            <span className="min-w-0 flex-1 truncate">{r.title}</span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onCancel} className="self-start py-2 text-xs text-neutral-600 hover:underline">
        Close
      </button>
    </div>
  )
}

// ── dirty-check helpers ─────────────────────────────────────────────────
//
// `save()` needs each section's changed flag separately (to fire only the
// ops that actually changed); the Ctrl/Cmd+S guard and the `beforeunload`
// guard both just need "is ANYTHING dirty". Factored out here so there's
// one definition of "changed" instead of two that could drift apart.

function metadataChanged(
  recipe: RecipeDetailType,
  title: string,
  mealType: string,
  servings: string,
  cookTime: string,
  cuisine: string,
  notes: string,
): boolean {
  return (
    title.trim() !== recipe.title ||
    mealType !== (recipe.mealType ?? '') ||
    servings !== String(recipe.servings) ||
    cookTime !== (recipe.cookTimeMinutes === null ? '' : String(recipe.cookTimeMinutes)) ||
    cuisine !== (recipe.cuisine ?? '') ||
    notes !== (recipe.notes ?? '')
  )
}

function ingredientsChanged(recipe: RecipeDetailType, ingredientLines: EditIngredientLine[]): boolean {
  const originalKey = JSON.stringify(seedIngredientLines(recipe.ingredients).map(({ key: _key, ...rest }) => rest))
  const currentKey = JSON.stringify(ingredientLines.map(({ key: _key, ...rest }) => rest))
  return originalKey !== currentKey
}

function stepsChanged(recipe: RecipeDetailType, stepLines: EditStepLine[]): boolean {
  const originalTexts = seedStepLines(recipe.steps).map((s) => s.text)
  const currentTexts = stepLines.map((s) => s.text)
  return JSON.stringify(originalTexts) !== JSON.stringify(currentTexts)
}

/** `null` means "not applicable this session" — `allRecipes` never loaded,
 * so Requires was never editable and must be treated as untouched rather
 * than dirty. */
function componentsChanged(recipe: RecipeDetailType, allRecipes: RecipeSummary[] | null, componentLines: EditComponentLine[]): boolean | null {
  if (!allRecipes) return null
  const originalKey = JSON.stringify(
    recipe.components
      .flatMap((c) => {
        const match = allRecipes.find((r) => r.slug === c.slug)
        return match ? [{ componentRecipeId: match.id, isRequired: c.isRequired }] : []
      })
      .sort((a, b) => a.componentRecipeId - b.componentRecipeId),
  )
  const currentKey = JSON.stringify(
    [...componentLines].map((c) => ({ componentRecipeId: c.componentRecipeId, isRequired: c.isRequired })).sort((a, b) => a.componentRecipeId - b.componentRecipeId),
  )
  return originalKey !== currentKey
}

function anyDirty(
  recipe: RecipeDetailType,
  title: string,
  mealType: string,
  servings: string,
  cookTime: string,
  cuisine: string,
  notes: string,
  ingredientLines: EditIngredientLine[],
  stepLines: EditStepLine[],
  allRecipes: RecipeSummary[] | null,
  componentLines: EditComponentLine[],
): boolean {
  return (
    metadataChanged(recipe, title, mealType, servings, cookTime, cuisine, notes) ||
    ingredientsChanged(recipe, ingredientLines) ||
    stepsChanged(recipe, stepLines) ||
    componentsChanged(recipe, allRecipes, componentLines) === true
  )
}

// ── main screen ────────────────────────────────────────────────────────

export function EditRecipe({ slug, onUnauthorized }: { slug: string; onUnauthorized: () => void }) {
  const [recipe, setRecipe] = useState<RecipeDetailType | null | undefined>(undefined)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [allRecipes, setAllRecipes] = useState<RecipeSummary[] | null>(null)

  const [title, setTitle] = useState('')
  // '' means "no meal type set" (null on the wire) — same convention as
  // `cuisine` below, not a real taxonomy value of its own.
  const [mealType, setMealType] = useState('')
  const [servings, setServings] = useState('')
  const [cookTime, setCookTime] = useState('')
  const [cuisine, setCuisine] = useState('')
  const [notes, setNotes] = useState('')

  const [ingredientLines, setIngredientLines] = useState<EditIngredientLine[]>([])
  const [stepLines, setStepLines] = useState<EditStepLine[]>([])
  const [componentLines, setComponentLines] = useState<EditComponentLine[]>([])
  const [pickingComponent, setPickingComponent] = useState(false)
  const [masterIngredients, setMasterIngredients] = useState<IngredientMasterItem[]>([])

  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // "Not the same" dismissals — session-only, never persisted. Keyed by the
  // blank line's own key, since a blank row is the anchor for its finding.
  const [dismissedPossibleLink, setDismissedPossibleLink] = useState<Set<string>>(new Set())

  useEffect(() => {
    setRecipe(undefined)
    setError(false)
    fetchRecipeDetail(slug)
      .then((r) => {
        setRecipe(r)
        if (r) {
          setTitle(r.title)
          setMealType(r.mealType ?? '')
          setServings(String(r.servings))
          setCookTime(r.cookTimeMinutes === null ? '' : String(r.cookTimeMinutes))
          setCuisine(r.cuisine ?? '')
          setNotes(r.notes ?? '')
          setIngredientLines(seedIngredientLines(r.ingredients))
          setStepLines(seedStepLines(r.steps))
        }
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setError('offline')
        else setError('other')
      })
    // Full-library fetch for the components picker (§6.8: "swap components").
    // Not read-through-cached (§8.4a excludes the full library from offline
    // storage — same reasoning as Pick), so this can fail offline while the
    // recipe itself loads fine from cache; handled by leaving allRecipes
    // null and hiding the Requires editor rather than showing broken state.
    fetchRecipes()
      .then(setAllRecipes)
      .catch(() => setAllRecipes(null))
    fetchIngredientMaster()
      .then(setMasterIngredients)
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, onUnauthorized])

  // Requires-links are keyed by id server-side but this screen only has
  // `recipe.components[].slug` from RecipeDetail — resolved against
  // `allRecipes` once both have loaded.
  useEffect(() => {
    if (!recipe || !allRecipes) return
    setComponentLines(
      recipe.components.flatMap((c) => {
        const match = allRecipes.find((r) => r.slug === c.slug)
        return match ? [{ componentRecipeId: match.id, slug: c.slug, title: c.title, heroImageKey: c.heroImageKey, isRequired: c.isRequired }] : []
      }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe, allRecipes])

  // Ctrl/Cmd+S saves — desktop convenience. `save` is a hoisted function
  // declaration defined further down, so referencing it here (before its
  // textual definition) is valid.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!busy && recipe) save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, recipe, title, mealType, servings, cookTime, cuisine, notes, ingredientLines, stepLines, componentLines, allRecipes])

  // Unsaved-changes guard — reuses the exact same change-detection `save()`
  // fires ops from (via the helpers above `EditRecipe`), rather than a
  // second, possibly-drifting notion of "dirty".
  useEffect(() => {
    if (!recipe) return
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!recipe) return
      if (anyDirty(recipe, title, mealType, servings, cookTime, cuisine, notes, ingredientLines, stepLines, allRecipes, componentLines)) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [recipe, title, mealType, servings, cookTime, cuisine, notes, ingredientLines, stepLines, componentLines, allRecipes])

  // Must run before the early returns below (recipe===undefined while
  // loading, etc.) — hooks can't be conditional, and `ingredientLines` is
  // just `[]` until the recipe loads, so this is safe to compute early.
  const duplicateFindings: DuplicateFinding[] = useMemo(() => findDuplicateIngredients(ingredientLines), [ingredientLines])
  const redundantBlankFindings = duplicateFindings.filter((f): f is RedundantBlankFinding => f.kind === 'redundant-blank')
  const repeatedUseFindings = duplicateFindings.filter((f): f is RepeatedUseFinding => f.kind === 'repeated-use')
  const possibleLinkFindings = duplicateFindings.filter(
    (f): f is PossibleLinkFinding => f.kind === 'possible-link' && !dismissedPossibleLink.has(f.blankKey) && f.candidates.length > 0,
  )
  const totalRemovableBlanks = redundantBlankFindings.reduce((n, f) => n + f.removableKeys.length, 0)
  // Rows the findings panel is talking about — mirrored onto the row itself
  // (subtle left-border tint) so the two visibly agree. Only actionable
  // findings mark rows; `repeated-use` is informational and marks nothing.
  const highlightedIngredientKeys = useMemo(() => {
    const set = new Set<string>()
    for (const f of redundantBlankFindings) for (const k of f.lineKeys) set.add(k)
    for (const f of possibleLinkFindings) {
      set.add(f.blankKey)
      set.add(f.candidates[0].unlinkedKey)
    }
    return set
  }, [redundantBlankFindings, possibleLinkFindings])

  if (error === 'offline') {
    return <p className="p-6 text-center text-sm text-neutral-700">This recipe isn't available offline to edit — only the recipes in your pool are cached.</p>
  }
  if (error === 'other') {
    return <p className="p-6 text-center text-sm text-neutral-700">Couldn't load this recipe.</p>
  }
  if (recipe === undefined) {
    return <p className="p-6 text-center text-sm text-neutral-600">Loading…</p>
  }
  if (recipe === null) {
    return <p className="p-6 text-center text-sm text-neutral-700">Recipe not found.</p>
  }

  function updateIngredient(index: number, next: EditIngredientLine) {
    setIngredientLines(ingredientLines.map((l, i) => (i === index ? next : l)))
  }

  function removeIngredientKeys(keys: string[]) {
    const set = new Set(keys)
    setIngredientLines(ingredientLines.filter((l) => !set.has(l.key)))
  }

  function linkPossibleMatch(finding: PossibleLinkFinding, candidate: PossibleLinkCandidate) {
    setIngredientLines(
      ingredientLines
        .filter((l) => l.key !== finding.blankKey)
        .map((l) => (l.key === candidate.unlinkedKey ? { ...l, ingredientId: finding.blankIngredientId, name: finding.blankIngredientName, newAllergens: null } : l)),
    )
  }

  async function save() {
    setBusy(true)
    setSaveError(null)
    let ok = true

    // 1. Scalar fields — recipe.update, only when something actually changed.
    if (metadataChanged(recipe!, title, mealType, servings, cookTime, cuisine, notes)) {
      ok =
        (await submitOp('recipe.update', {
          recipeId: recipe!.id,
          title: title.trim(),
          mealType: mealType === '' ? null : mealType,
          servings: servings === '' ? undefined : Number(servings),
          cookTimeMinutes: cookTime === '' ? null : Number(cookTime),
          cuisine: cuisine.trim() === '' ? null : cuisine.trim(),
          notes: notes.trim() === '' ? null : notes.trim(),
        })) && ok
    }

    // 2. Ingredients — always re-sent if the list itself was touched; a
    // cheap JSON compare against the seeded shape is enough to skip a no-op
    // save without hand-rolling a deep-equal.
    if (ingredientsChanged(recipe!, ingredientLines)) {
      const newIngredients = ingredientLines
        .filter((l) => l.newAllergens !== null)
        .map((l) => ({ name: l.name.trim(), containsAllergens: l.newAllergens ?? [] }))
      const ingredients = ingredientLines.map((l) => ({
        ingredientId: l.ingredientId ?? undefined,
        ingredientName: l.ingredientId === null && l.newAllergens !== null ? l.name.trim() : undefined,
        displayText: l.name.trim(),
        amount: parseAmountInput(l.amount),
        unit: canonicalizeUnit(l.unit),
        prepNote: l.prepNote.trim() === '' ? null : l.prepNote.trim(),
        group: l.group.trim() === '' ? null : l.group.trim(),
        isOptional: l.isOptional,
      }))
      ok = (await submitOp('recipe.replace_ingredients', { recipeId: recipe!.id, newIngredients, ingredients })) && ok
    }

    // 3. Steps — plain text only; the server re-derives every timeline field.
    const currentStepTexts = stepLines.map((s) => s.text)
    if (stepsChanged(recipe!, stepLines)) {
      ok = (await submitOp('recipe.replace_steps', { recipeId: recipe!.id, stepTexts: currentStepTexts })) && ok
    }

    // 4. Components — only when both the original and current sets resolved
    // (i.e. allRecipes loaded); otherwise this section was never editable
    // this session and must be left untouched.
    if (allRecipes) {
      if (componentsChanged(recipe!, allRecipes, componentLines)) {
        ok =
          (await submitOp('recipe.replace_components', {
            recipeId: recipe!.id,
            components: componentLines.map((c) => ({ componentRecipeId: c.componentRecipeId, isRequired: c.isRequired })),
          })) && ok
      }
    }

    setBusy(false)
    if (ok) navigate(`/recipes/${slug}`)
    else setSaveError("Couldn't save everything — check your connection and try again.")
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-6 sm:px-6 lg:max-w-5xl">
      <h1 className="text-xl font-medium text-neutral-800">Edit recipe</h1>

      {saveError && <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{saveError}</p>}

      <section className="flex flex-col gap-4">
        <Field label="Name">
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Meal type">
          <select value={mealType} onChange={(e) => setMealType(e.target.value)} className={inputClass}>
            <option value="">—</option>
            {/* A legacy value outside the current 10 (taxonomy drift, not
                a bug) still needs to show as itself rather than snap to
                blank — injected first, deduped against the real list. */}
            {mealType !== '' && !MEAL_TYPES.includes(mealType as (typeof MEAL_TYPES)[number]) && <option value={mealType}>{mealType}</option>}
            {MEAL_TYPES.map((mt) => (
              <option key={mt} value={mt}>
                {mt}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <Field label="Serves">
              <input value={servings} onChange={(e) => setServings(e.target.value)} inputMode="numeric" className={inputClass} />
            </Field>
          </div>
          <div className="min-w-0 flex-1">
            <Field label="Minutes">
              <input value={cookTime} onChange={(e) => setCookTime(e.target.value)} inputMode="numeric" className={inputClass} />
            </Field>
          </div>
        </div>
        <Field label="Cuisine">
          <input value={cuisine} onChange={(e) => setCuisine(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Notes">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={inputClass} />
        </Field>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-700">Ingredients</h2>
        <datalist id="canonical-unit-options">
          {CANONICAL_UNITS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>

        {(redundantBlankFindings.length > 0 || repeatedUseFindings.length > 0 || possibleLinkFindings.length > 0) && (
          <div className="flex flex-col gap-2.5 rounded-lg border border-accent-200 bg-accent-50 p-3 text-sm">
            {redundantBlankFindings.map((f) => (
              <div key={`rb-${f.ingredientId}`} className="flex flex-wrap items-center gap-2">
                <span className="text-neutral-800">{f.ingredientName} is listed twice — one row has no amount.</span>
                {f.removableKeys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => removeIngredientKeys([k])}
                    className="rounded-md border border-accent-300 bg-neutral-0 px-2.5 py-1.5 text-xs font-medium text-accent-800 hover:border-accent-500"
                  >
                    Remove empty row
                  </button>
                ))}
              </div>
            ))}
            {redundantBlankFindings.length > 1 && (
              <button
                type="button"
                onClick={() => removeIngredientKeys(redundantBlankFindings.flatMap((f) => f.removableKeys))}
                className="self-start rounded-md border border-accent-300 bg-neutral-0 px-2.5 py-1.5 text-xs font-medium text-accent-800 hover:border-accent-500"
              >
                Remove all {totalRemovableBlanks} empty duplicates
              </button>
            )}

            {repeatedUseFindings.map((f) => (
              <p key={`ru-${f.ingredientId}`} className="text-neutral-600 italic">
                {f.ingredientName} is listed twice, both with amounts — this is probably deliberate.
              </p>
            ))}

            {possibleLinkFindings.map((f) => {
              const top = f.candidates[0]
              return (
                <div key={`pl-${f.blankKey}`} className="flex flex-wrap items-center gap-2">
                  <span className="text-neutral-800">
                    “{top.unlinkedName}” has no linked ingredient. This recipe also lists {f.blankIngredientName} with no amount — same thing?
                  </span>
                  <button
                    type="button"
                    onClick={() => linkPossibleMatch(f, top)}
                    className="rounded-md border border-accent-300 bg-neutral-0 px-2.5 py-1.5 text-xs font-medium text-accent-800 hover:border-accent-500"
                  >
                    Link them
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedPossibleLink(new Set(dismissedPossibleLink).add(f.blankKey))}
                    className="py-1 text-xs text-neutral-600 hover:underline"
                  >
                    Not the same
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <div className={`hidden text-xs font-medium tracking-wide text-neutral-600 uppercase lg:grid lg:items-center lg:gap-3 lg:pb-1 ${INGREDIENT_GRID_COLS}`}>
          <span>Amount</span>
          <span>Unit</span>
          <span>Ingredient</span>
          <span>Prep note</span>
          <span>Group</span>
          <span aria-hidden />
        </div>

        <div className="flex flex-col gap-2 lg:gap-0">
          {ingredientLines.map((line, i) => (
            <IngredientEditRow
              key={line.key}
              line={line}
              masterIngredients={masterIngredients}
              highlighted={highlightedIngredientKeys.has(line.key)}
              onChange={(next) => updateIngredient(i, next)}
              onUp={() => setIngredientLines(move(ingredientLines, i, -1))}
              onDown={() => setIngredientLines(move(ingredientLines, i, 1))}
              onRemove={() => setIngredientLines(ingredientLines.filter((_, idx) => idx !== i))}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setIngredientLines([...ingredientLines, blankIngredientLine()])}
          className="self-start rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          + Add ingredient
        </button>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-700">Steps</h2>
        <ol className="flex flex-col gap-2">
          {stepLines.map((step, i) => (
            <li key={step.key} className="flex items-start gap-2 rounded-lg border border-neutral-200 p-3 lg:hover:bg-neutral-50">
              <span className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-100 text-xs font-medium text-accent-700">
                {i + 1}
              </span>
              <textarea
                value={step.text}
                onChange={(e) => setStepLines(stepLines.map((s, idx) => (idx === i ? { ...s, text: e.target.value } : s)))}
                rows={2}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <RowControls
                onUp={() => setStepLines(move(stepLines, i, -1))}
                onDown={() => setStepLines(move(stepLines, i, 1))}
                onRemove={() => setStepLines(stepLines.filter((_, idx) => idx !== i))}
                removeLabel={`Remove step ${i + 1}`}
              />
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={() => setStepLines([...stepLines, { key: nextKey(), text: '' }])}
          className="self-start rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          + Add step
        </button>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-700">Requires</h2>
        {!allRecipes && <p className="text-sm text-neutral-600">Needs a connection to edit — showing what's already linked.</p>}
        <div className="flex flex-col gap-2">
          {componentLines.map((c) => (
            <div key={c.componentRecipeId} className="flex items-center gap-3 rounded-lg border border-neutral-200 p-2.5 lg:hover:bg-neutral-50">
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
                {c.heroImageKey && <img src={imageUrl(c.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
              </div>
              <span className="min-w-0 flex-1 truncate text-sm text-neutral-700">{c.title}</span>
              {allRecipes && (
                <>
                  <label className="flex min-h-11 shrink-0 items-center gap-1.5 px-1 text-xs text-neutral-600 lg:min-h-0 lg:px-0">
                    <input
                      type="checkbox"
                      checked={!c.isRequired}
                      onChange={(e) =>
                        setComponentLines(componentLines.map((x) => (x.componentRecipeId === c.componentRecipeId ? { ...x, isRequired: !e.target.checked } : x)))
                      }
                      className="h-5 w-5 lg:h-4 lg:w-4"
                    />
                    Optional
                  </label>
                  <button
                    type="button"
                    onClick={() => setComponentLines(componentLines.filter((x) => x.componentRecipeId !== c.componentRecipeId))}
                    aria-label={`Remove ${c.title}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-neutral-600 hover:bg-red-50 hover:text-red-600 lg:h-9 lg:w-9"
                  >
                    ✕
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
        {allRecipes && !pickingComponent && (
          <button
            type="button"
            onClick={() => setPickingComponent(true)}
            className="self-start rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            + Add a component
          </button>
        )}
        {allRecipes && pickingComponent && (
          <ComponentPicker
            candidates={allRecipes.filter((r) => r.isComponent && r.id !== recipe.id)}
            excludeIds={new Set(componentLines.map((c) => c.componentRecipeId))}
            onPick={(r) => {
              setComponentLines([...componentLines, { componentRecipeId: r.id, slug: r.slug, title: r.title, heroImageKey: r.heroImageKey, isRequired: true }])
              setPickingComponent(false)
            }}
            onCancel={() => setPickingComponent(false)}
          />
        )}
      </section>

      {/* Sticky so Save is always reachable on a long form. The bottom
          offset clears the mobile tab bar (`fixed`, ~69px plus its own
          safe-area padding — see TabBar.tsx) below `lg:`; the tab bar is
          gone above `lg:` (replaced by DesktopNav's left rail), so the bar
          sticks flush to the viewport bottom there instead. */}
      <div
        className="sticky bottom-[calc(env(safe-area-inset-bottom)+69px)] z-10 -mx-4 flex items-center gap-3 border-t border-neutral-200 bg-neutral-50 px-4 py-3 sm:-mx-6 sm:px-6 lg:bottom-0"
      >
        <button
          type="button"
          disabled={busy || title.trim().length === 0}
          onClick={save}
          className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" onClick={() => navigate(`/recipes/${slug}`)} className="py-3 text-sm text-neutral-600 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  )
}
