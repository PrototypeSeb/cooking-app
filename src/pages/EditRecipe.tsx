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
 */
import { useEffect, useState } from 'react'
import {
  fetchRecipeDetail,
  fetchRecipes,
  imageUrl,
  OfflineError,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type IngredientSearchResult,
  type RecipeDetail as RecipeDetailType,
  type RecipeSummary,
} from '../lib/api'
import { navigate } from '../router'

// Mirrors workers/api/src/import/allergens.ts's ALLERGENS exactly — the
// client has no endpoint that returns this list, and it changes rarely
// enough (D6 process, not user data) that duplicating it here beats adding
// a network round trip just to render nine checkboxes.
const ALLERGENS = ['peanuts', 'tree_nuts', 'milk', 'eggs', 'fish', 'shellfish', 'soy', 'wheat', 'sesame'] as const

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

function parseAmountInput(v: string): number | null {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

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
      <button type="button" onClick={onUp} aria-label="Move up" className="flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100">
        ↑
      </button>
      <button type="button" onClick={onDown} aria-label="Move down" className="flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100">
        ↓
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-red-50 hover:text-red-600"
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

/** Inline search + "add as new" panel, opened under a row to (re)link it. */
function IngredientLinkPicker({ onPick, onCreateNew, onCancel }: { onPick: (id: number, name: string) => void; onCreateNew: (name: string, allergens: string[]) => void; onCancel: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [newAllergens, setNewAllergens] = useState<string[]>([])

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

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border border-accent-200 bg-accent-50 p-2.5">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search ingredients…"
        className={smallInputClass}
      />
      {results.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {results.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onPick(r.id, r.name)}
              className="rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-2 text-xs text-neutral-700 hover:border-accent-400"
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      {query.trim().length >= 2 && (
        <div className="flex flex-col gap-2 border-t border-accent-200 pt-2">
          <button
            type="button"
            onClick={() => onCreateNew(query.trim(), newAllergens)}
            className="self-start rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-2 text-xs text-neutral-700 hover:border-accent-400"
          >
            Add “{query.trim()}” as a new ingredient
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
      )}
      <button type="button" onClick={onCancel} className="self-start py-2 text-xs text-neutral-600 hover:underline">
        Cancel
      </button>
    </div>
  )
}

function IngredientEditRow({
  line,
  onChange,
  onUp,
  onDown,
  onRemove,
}: {
  line: EditIngredientLine
  onChange: (line: EditIngredientLine) => void
  onUp: () => void
  onDown: () => void
  onRemove: () => void
}) {
  const [linking, setLinking] = useState(false)
  const linked = line.ingredientId !== null
  const pendingNew = line.newAllergens !== null

  return (
    <div className="rounded-lg border border-neutral-200 p-3">
      <div className="flex items-start gap-2">
        <div className="w-16 shrink-0">
          <input value={line.amount} onChange={(e) => onChange({ ...line, amount: e.target.value })} inputMode="decimal" placeholder="Amt" className={smallInputClass} />
        </div>
        <div className="w-20 shrink-0">
          <input value={line.unit} onChange={(e) => onChange({ ...line, unit: e.target.value })} placeholder="Unit" className={smallInputClass} />
        </div>
        <div className="min-w-0 flex-1">
          {linked ? (
            <div className="flex h-full min-h-9 items-center text-sm text-neutral-800">{line.name}</div>
          ) : (
            <input
              value={line.name}
              onChange={(e) => onChange({ ...line, name: e.target.value })}
              placeholder="Ingredient name"
              className={smallInputClass}
            />
          )}
        </div>
        <RowControls onUp={onUp} onDown={onDown} onRemove={onRemove} removeLabel={`Remove ${line.name || 'ingredient'}`} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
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
        <label className="flex shrink-0 items-center gap-1.5 text-xs text-neutral-600">
          <input type="checkbox" checked={line.isOptional} onChange={(e) => onChange({ ...line, isOptional: e.target.checked })} className="h-4 w-4" />
          Optional
        </label>
      </div>

      <div className="mt-2 flex items-center gap-2 text-xs">
        {linked && (
          <>
            <span className="text-neutral-600">Linked ingredient</span>
            <button type="button" onClick={() => setLinking(true)} className="text-accent-800 hover:underline">
              Change link
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...line, ingredientId: null, newAllergens: null })}
              className="text-neutral-600 hover:underline"
            >
              Unlink (keep as typed text)
            </button>
          </>
        )}
        {!linked && pendingNew && <span className="text-accent-700">New ingredient — will be added</span>}
        {!linked && !pendingNew && (
          <>
            <span className="text-neutral-600">Not linked — saved as plain text</span>
            <button type="button" onClick={() => setLinking(true)} className="text-accent-800 hover:underline">
              Link…
            </button>
          </>
        )}
      </div>

      {linking && (
        <IngredientLinkPicker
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
  return steps.map((s) => ({ key: nextKey(), text: s.text }))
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

// ── main screen ────────────────────────────────────────────────────────

export function EditRecipe({ slug, onUnauthorized }: { slug: string; onUnauthorized: () => void }) {
  const [recipe, setRecipe] = useState<RecipeDetailType | null | undefined>(undefined)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [allRecipes, setAllRecipes] = useState<RecipeSummary[] | null>(null)

  const [title, setTitle] = useState('')
  const [servings, setServings] = useState('')
  const [cookTime, setCookTime] = useState('')
  const [cuisine, setCuisine] = useState('')
  const [notes, setNotes] = useState('')

  const [ingredientLines, setIngredientLines] = useState<EditIngredientLine[]>([])
  const [stepLines, setStepLines] = useState<EditStepLine[]>([])
  const [componentLines, setComponentLines] = useState<EditComponentLine[]>([])
  const [pickingComponent, setPickingComponent] = useState(false)

  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    setRecipe(undefined)
    setError(false)
    fetchRecipeDetail(slug)
      .then((r) => {
        setRecipe(r)
        if (r) {
          setTitle(r.title)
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

  if (error === 'offline') {
    return <p className="p-6 text-center text-sm text-neutral-700">This recipe isn't available offline to edit — only this week's planned recipes are cached.</p>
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

  async function save() {
    setBusy(true)
    setSaveError(null)
    let ok = true

    // 1. Scalar fields — recipe.update, only when something actually changed.
    const metadataChanged =
      title.trim() !== recipe!.title ||
      servings !== String(recipe!.servings) ||
      cookTime !== (recipe!.cookTimeMinutes === null ? '' : String(recipe!.cookTimeMinutes)) ||
      cuisine !== (recipe!.cuisine ?? '') ||
      notes !== (recipe!.notes ?? '')
    if (metadataChanged) {
      ok =
        (await submitOp('recipe.update', {
          recipeId: recipe!.id,
          title: title.trim(),
          servings: servings === '' ? undefined : Number(servings),
          cookTimeMinutes: cookTime === '' ? null : Number(cookTime),
          cuisine: cuisine.trim() === '' ? null : cuisine.trim(),
          notes: notes.trim() === '' ? null : notes.trim(),
        })) && ok
    }

    // 2. Ingredients — always re-sent if the list itself was touched; a
    // cheap JSON compare against the seeded shape is enough to skip a no-op
    // save without hand-rolling a deep-equal.
    const originalIngredientsKey = JSON.stringify(seedIngredientLines(recipe!.ingredients).map(({ key: _key, ...rest }) => rest))
    const currentIngredientsKey = JSON.stringify(ingredientLines.map(({ key: _key, ...rest }) => rest))
    if (originalIngredientsKey !== currentIngredientsKey) {
      const newIngredients = ingredientLines
        .filter((l) => l.newAllergens !== null)
        .map((l) => ({ name: l.name.trim(), containsAllergens: l.newAllergens ?? [] }))
      const ingredients = ingredientLines.map((l) => ({
        ingredientId: l.ingredientId ?? undefined,
        ingredientName: l.ingredientId === null && l.newAllergens !== null ? l.name.trim() : undefined,
        displayText: l.name.trim(),
        amount: parseAmountInput(l.amount),
        unit: l.unit.trim() === '' ? null : l.unit.trim(),
        prepNote: l.prepNote.trim() === '' ? null : l.prepNote.trim(),
        group: l.group.trim() === '' ? null : l.group.trim(),
        isOptional: l.isOptional,
      }))
      ok = (await submitOp('recipe.replace_ingredients', { recipeId: recipe!.id, newIngredients, ingredients })) && ok
    }

    // 3. Steps — plain text only; the server re-derives every timeline field.
    const originalStepTexts = recipe!.steps.map((s) => s.text)
    const currentStepTexts = stepLines.map((s) => s.text)
    if (JSON.stringify(originalStepTexts) !== JSON.stringify(currentStepTexts)) {
      ok = (await submitOp('recipe.replace_steps', { recipeId: recipe!.id, stepTexts: currentStepTexts })) && ok
    }

    // 4. Components — only when both the original and current sets resolved
    // (i.e. allRecipes loaded); otherwise this section was never editable
    // this session and must be left untouched.
    if (allRecipes) {
      const originalComponentsKey = JSON.stringify(
        recipe!.components
          .flatMap((c) => {
            const match = allRecipes.find((r) => r.slug === c.slug)
            return match ? [{ componentRecipeId: match.id, isRequired: c.isRequired }] : []
          })
          .sort((a, b) => a.componentRecipeId - b.componentRecipeId),
      )
      const currentComponentsKey = JSON.stringify(
        [...componentLines].map((c) => ({ componentRecipeId: c.componentRecipeId, isRequired: c.isRequired })).sort((a, b) => a.componentRecipeId - b.componentRecipeId),
      )
      if (originalComponentsKey !== currentComponentsKey) {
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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-28 sm:px-6">
      <h1 className="text-xl font-medium text-neutral-800">Edit recipe</h1>

      {saveError && <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{saveError}</p>}

      <section className="flex flex-col gap-4">
        <Field label="Name">
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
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
        <div className="flex flex-col gap-2">
          {ingredientLines.map((line, i) => (
            <IngredientEditRow
              key={line.key}
              line={line}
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
            <li key={step.key} className="flex items-start gap-2 rounded-lg border border-neutral-200 p-3">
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
            <div key={c.componentRecipeId} className="flex items-center gap-3 rounded-lg border border-neutral-200 p-2.5">
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
                {c.heroImageKey && <img src={imageUrl(c.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
              </div>
              <span className="min-w-0 flex-1 truncate text-sm text-neutral-700">{c.title}</span>
              {allRecipes && (
                <>
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-neutral-600">
                    <input
                      type="checkbox"
                      checked={!c.isRequired}
                      onChange={(e) =>
                        setComponentLines(componentLines.map((x) => (x.componentRecipeId === c.componentRecipeId ? { ...x, isRequired: !e.target.checked } : x)))
                      }
                      className="h-4 w-4"
                    />
                    Optional
                  </label>
                  <button
                    type="button"
                    onClick={() => setComponentLines(componentLines.filter((x) => x.componentRecipeId !== c.componentRecipeId))}
                    aria-label={`Remove ${c.title}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-red-50 hover:text-red-600"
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

      <div className="flex items-center gap-3 pt-1">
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
