/**
 * Session 9 — a dedicated ingredient editor.
 *
 * Before this, the only INSERT INTO ingredients anywhere in the app was a
 * side effect of `recipe.create` / `recipe.replace_ingredients` (see
 * `ingredient.create`'s own comment in lib/api.ts for why that path never
 * wrote a `pantry_state` row, so anything it created was invisible to
 * Pantry forever). And the only in-app EDIT of an ingredient's own record
 * was `IngredientDetailModal`'s EditPanel — store/aisle/never-buy/merge
 * only, because that modal is reachable from the grocery list and stayed
 * deliberately narrow (see that file's header). Category, aliases, and
 * preferred brand had no editor anywhere. This screen is that editor, and
 * the first standalone way to *create* an ingredient by hand.
 *
 * Two routes, one component: `/ingredients/new` (the + menu's "Add an
 * ingredient") and `/ingredients/:id/edit` (a Pantry row's expand panel,
 * and a link from IngredientDetailModal's edit mode) — `ingredientId`
 * present or absent is what tells the two apart, same shape as
 * `RecipeDetail`/`EditRecipe` splitting on a slug prop rather than two
 * separate components with duplicated field markup.
 *
 * `sourcing_type` and `manual_override` are explicitly "never visible
 * during planning or shopping" per §6.6 — but this IS a settings surface,
 * the same category Pantry's own expanded row already puts `sourcing_type`
 * and `manual_override` in. So `sourcing_type` gets a real (plain-language)
 * control below. `manual_override` ("always put on the list") does NOT —
 * it's keyed to a specific `pantry_state` row that only exists once an
 * ingredient does, so it stays exactly where it already lives, on Pantry's
 * own row, rather than growing a second control here that would be
 * meaningless on the create path.
 *
 * The raw enum this screen writes into `sourcing_type` is
 * `'By Exception' | 'Auto-Trigger'` (0001_initial_schema.sql's CHECK
 * constraint) — plumbing words, and "By Exception" fails the Maizah test
 * outright. Mapped to plain language for the two radio options below:
 *
 *   'By Exception'   -> "Only when a recipe needs it"
 *   'Auto-Trigger'   -> "Always — it's a staple we restock"
 *
 * `usage_frequency` ("how often we restock") only makes sense once the
 * staple option is chosen, so its `<select>` is conditionally rendered
 * rather than always visible and disabled.
 *
 * Phase E4 (PRD-EXPANSION §3.4.5): Collapsed "Nutrition (per 100 g)" section
 * with 5 macro fields, source chip, Clear button, and "Unit weights" sub-list.
 */
import { useEffect, useState, type ReactNode } from 'react'
import {
  fetchIngredientDetail,
  fetchIngredientMaster,
  fetchPantry,
  OfflineError,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type IngredientCreatePayload,
  type IngredientDetail,
  type IngredientFields,
  type IngredientMasterItem,
  type IngredientNutrition,
  type IngredientSearchResult,
  type IngredientUpdatePayload,
} from '../lib/api'
import { findSimilarMasterMatch } from '../../shared/ingredient-fuzzy'
import { formatStoreName } from '../lib/demo'
import { STORES as STORE_OPTIONS } from '../lib/stores'
import { navigate } from '../router'

// The server's exact two values — see the module docblock above for the
// plain-language mapping. Written down once, here, rather than re-typed at
// each call site.
const SOURCING_EXCEPTION = 'By Exception'
const SOURCING_STAPLE = 'Auto-Trigger'

// 0001_initial_schema.sql's `usage_frequency` CHECK constraint, exhaustive.
const USAGE_FREQUENCIES = ['Daily', 'Weekly', 'Biweekly', 'Monthly', 'Rare'] as const

const inputClass =
  'w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-base text-neutral-800 placeholder:text-neutral-600 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200'
// text-base (16px), not text-sm — anything smaller makes iOS Safari zoom
// the page on focus.

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium tracking-wide text-neutral-600 uppercase">{label}</span>
      {children}
      {hint && <span className="text-xs font-normal text-neutral-600 normal-case">{hint}</span>}
    </label>
  )
}

/** Shared chip-list UI for both `aliases` and `groceryLocation` below. */
function ChipInput({
  values,
  onAdd,
  onRemove,
  placeholder,
}: {
  values: string[]
  onAdd: (v: string) => void
  onRemove: (v: string) => void
  placeholder: string
}) {
  const [input, setInput] = useState('')
  function commit() {
    const v = input.trim()
    if (v && !values.includes(v)) onAdd(v)
    setInput('')
  }
  return (
    <div className="flex flex-col gap-2">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {values.map((v) => (
            <li key={v} className="flex items-center gap-1 rounded-full bg-neutral-100 py-1 pr-1 pl-2.5 text-xs text-neutral-700">
              {v}
              <button
                type="button"
                onClick={() => onRemove(v)}
                aria-label={`Remove ${v}`}
                className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-200"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
          }}
          placeholder={placeholder}
          className={inputClass}
        />
        <button
          type="button"
          onClick={commit}
          className="shrink-0 rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          Add
        </button>
      </div>
    </div>
  )
}

type LoadState = 'loading' | 'ready' | 'offline' | 'error'

interface LocalUnitWeight {
  unit: string
  gramsPerUnit: number
}

export function IngredientEditor({
  ingredientId,
  onUnauthorized,
}: {
  ingredientId?: number
  onUnauthorized: () => void
}) {
  const isEdit = ingredientId !== undefined

  const [status, setStatus] = useState<LoadState>(isEdit ? 'loading' : 'ready')
  // What `neverPurchase` was when the record loaded — `ingredient.set_never_purchase`
  // is a second op, fired only when this actually changed, same guard
  // IngredientDetailModal's EditPanel already uses.
  const [initialNeverPurchase, setInitialNeverPurchase] = useState(false)

  const [initialNutrition, setInitialNutrition] = useState<IngredientNutrition | null>(null)
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const [carbs, setCarbs] = useState('')
  const [fat, setFat] = useState('')
  const [fiber, setFiber] = useState('')
  const [nutritionSource, setNutritionSource] = useState<string | null>(null)
  const [nutritionFdcId, setNutritionFdcId] = useState<number | null>(null)
  const [nutritionCleared, setNutritionCleared] = useState(false)

  const [initialUnitWeights, setInitialUnitWeights] = useState<LocalUnitWeight[]>([])
  const [unitWeights, setUnitWeights] = useState<LocalUnitWeight[]>([])
  const [newUnit, setNewUnit] = useState('')
  const [newGrams, setNewGrams] = useState('')

  const [name, setName] = useState('')
  const [aliases, setAliases] = useState<string[]>([])
  const [ingredientType, setIngredientType] = useState('')
  const [categorySuggestions, setCategorySuggestions] = useState<string[]>([])
  const [defaultStore, setDefaultStore] = useState('')
  const [groceryLocation, setGroceryLocation] = useState<string[]>([])
  const [preferredBrand, setPreferredBrand] = useState('')
  const [sourcingType, setSourcingType] = useState('')
  const [usageFrequency, setUsageFrequency] = useState('')
  const [neverPurchase, setNeverPurchase] = useState(false)

  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [masterIngredients, setMasterIngredients] = useState<IngredientMasterItem[]>([])

  const [mergeQuery, setMergeQuery] = useState('')
  const [mergeResults, setMergeResults] = useState<IngredientSearchResult[]>([])
  const [mergeTarget, setMergeTarget] = useState<IngredientSearchResult | null>(null)
  const [merging, setMerging] = useState(false)

  useEffect(() => {
    if (isEdit) return
    fetchIngredientMaster()
      .then(setMasterIngredients)
      .catch(() => {})
  }, [isEdit])

  useEffect(() => {
    if (!isEdit || ingredientId === undefined || mergeQuery.trim().length < 2) {
      setMergeResults([])
      return
    }
    let cancelled = false
    searchIngredients(mergeQuery)
      .then((results) => {
        if (!cancelled) setMergeResults(results.filter((r) => r.id !== ingredientId))
      })
      .catch(() => {
        if (!cancelled) setMergeResults([])
      })
    return () => {
      cancelled = true
    }
  }, [isEdit, ingredientId, mergeQuery])

  const similarMatch = !isEdit && name.trim().length > 0 ? findSimilarMasterMatch(name, masterIngredients) : null
  const isExactDuplicate = similarMatch?.kind === 'exact'

  // Category suggestions for the free-text field below — not the full
  // ingredient master, just the distinct category names Pantry already
  // groups by (`fetchPantry`'s own `categories[].name`). A failure here
  // (offline, slow network) just means the field has no suggestions this
  // session, never a blocking error — this screen has no offline
  // requirement of its own.
  useEffect(() => {
    fetchPantry()
      .then((p) => setCategorySuggestions(p.categories.map((c) => c.name)))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (ingredientId === undefined) return
    let cancelled = false
    setStatus('loading')
    fetchIngredientDetail(ingredientId)
      .then((d: IngredientDetail) => {
        if (cancelled) return
        setName(d.name)
        setAliases(d.aliases)
        setIngredientType(d.ingredientType ?? '')
        setDefaultStore(d.defaultStore ?? '')
        setGroceryLocation(d.groceryLocation)
        setPreferredBrand(d.preferredBrand ?? '')
        setSourcingType(d.sourcingType ?? '')
        setUsageFrequency(d.usageFrequency ?? '')
        setNeverPurchase(d.neverPurchase)
        setInitialNeverPurchase(d.neverPurchase)

        setInitialNutrition(d.nutrition)
        if (d.nutrition) {
          setKcal(d.nutrition.kcalPer100g !== null ? String(d.nutrition.kcalPer100g) : '')
          setProtein(d.nutrition.proteinGPer100g !== null ? String(d.nutrition.proteinGPer100g) : '')
          setCarbs(d.nutrition.carbsGPer100g !== null ? String(d.nutrition.carbsGPer100g) : '')
          setFat(d.nutrition.fatGPer100g !== null ? String(d.nutrition.fatGPer100g) : '')
          setFiber(d.nutrition.fiberGPer100g !== null ? String(d.nutrition.fiberGPer100g) : '')
          setNutritionSource(d.nutrition.source)
          setNutritionFdcId(d.nutrition.fdcId)
        } else {
          setKcal('')
          setProtein('')
          setCarbs('')
          setFat('')
          setFiber('')
          setNutritionSource(null)
          setNutritionFdcId(null)
        }
        setNutritionCleared(false)

        const mappedWeights: LocalUnitWeight[] = (d.unitWeights ?? []).map((w) => ({
          unit: w.unit,
          gramsPerUnit: w.gramsPerUnit,
        }))
        setInitialUnitWeights(mappedWeights)
        setUnitWeights(mappedWeights)

        setStatus('ready')
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setStatus('offline')
        else setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [ingredientId, onUnauthorized])

  function handleClearNutrition() {
    setKcal('')
    setProtein('')
    setCarbs('')
    setFat('')
    setFiber('')
    setNutritionSource(null)
    setNutritionFdcId(null)
    setNutritionCleared(true)
  }

  function handleAddUnitWeight() {
    const u = newUnit.trim().toLowerCase()
    const g = parseFloat(newGrams)
    if (!u || isNaN(g) || g <= 0) return
    setUnitWeights((prev) => {
      const filtered = prev.filter((item) => item.unit.toLowerCase() !== u)
      return [...filtered, { unit: u, gramsPerUnit: g }]
    })
    setNewUnit('')
    setNewGrams('')
  }

  function handleRemoveUnitWeight(unitToRemove: string) {
    setUnitWeights((prev) => prev.filter((item) => item.unit !== unitToRemove))
  }

  async function confirmMerge() {
    if (!isEdit || ingredientId === undefined || !mergeTarget || merging) return
    setMerging(true)
    setSaveError(null)
    const ok = await submitOp('ingredient.merge', { sourceId: ingredientId, targetId: mergeTarget.id })
    setMerging(false)
    if (ok) navigate('/pantry')
    else setSaveError("Couldn't merge right now — check your connection and try again.")
  }

  async function save() {
    const trimmedName = name.trim()
    if (!trimmedName || busy) return
    setBusy(true)
    setSaveError(null)

    const fields: IngredientFields = {
      ingredientType: ingredientType.trim() || null,
      defaultStore: defaultStore || null,
      groceryLocation,
      aliases,
      preferredBrand: preferredBrand.trim() || null,
      sourcingType: sourcingType || null,
      // Only meaningful once "staple" is chosen — cleared rather than sent
      // stale if the user typed a cadence in, then switched back to
      // "only when a recipe needs it".
      usageFrequency: sourcingType === SOURCING_STAPLE ? usageFrequency || null : null,
    }

    let ok: boolean
    if (isExactDuplicate) {
      setBusy(false)
      return
    }
    if (ingredientId !== undefined) {
      ok = await submitOp('ingredient.update', {
        ingredientId,
        name: trimmedName,
        ...fields,
      } satisfies IngredientUpdatePayload)

      if (ok && neverPurchase !== initialNeverPurchase) {
        ok = (await submitOp('ingredient.set_never_purchase', { ingredientId, neverPurchase })) && ok
      }

      const hasEnteredNutrition = kcal !== '' || protein !== '' || carbs !== '' || fat !== '' || fiber !== ''
      if (ok) {
        if (nutritionCleared || (!hasEnteredNutrition && initialNutrition !== null)) {
          if (initialNutrition !== null) {
            ok = (await submitOp('ingredient.clear_nutrition', { ingredientId })) && ok
          }
        } else if (hasEnteredNutrition) {
          const newKcal = kcal !== '' ? Number(kcal) : null
          const newProtein = protein !== '' ? Number(protein) : null
          const newCarbs = carbs !== '' ? Number(carbs) : null
          const newFat = fat !== '' ? Number(fat) : null
          const newFiber = fiber !== '' ? Number(fiber) : null
          const source = (nutritionSource as 'usda_fdc' | 'manual' | 'label') || 'manual'
          const fdcId = nutritionFdcId ?? null

          const changed =
            !initialNutrition ||
            initialNutrition.kcalPer100g !== newKcal ||
            initialNutrition.proteinGPer100g !== newProtein ||
            initialNutrition.carbsGPer100g !== newCarbs ||
            initialNutrition.fatGPer100g !== newFat ||
            initialNutrition.fiberGPer100g !== newFiber ||
            initialNutrition.source !== source ||
            initialNutrition.fdcId !== fdcId

          if (changed) {
            ok =
              (await submitOp('ingredient.set_nutrition', {
                ingredientId,
                kcalPer100g: newKcal,
                proteinGPer100g: newProtein,
                carbsGPer100g: newCarbs,
                fatGPer100g: newFat,
                fiberGPer100g: newFiber,
                source,
                fdcId,
              })) && ok
          }
        }
      }

      if (ok) {
        const removed = initialUnitWeights.filter((init) => !unitWeights.some((uw) => uw.unit === init.unit))
        for (const r of removed) {
          ok = (await submitOp('ingredient.clear_unit_weight', { ingredientId, unit: r.unit })) && ok
        }

        const addedOrUpdated = unitWeights.filter((uw) => {
          const orig = initialUnitWeights.find((init) => init.unit === uw.unit)
          return !orig || orig.gramsPerUnit !== uw.gramsPerUnit
        })
        for (const a of addedOrUpdated) {
          ok =
            (await submitOp('ingredient.set_unit_weight', {
              ingredientId,
              unit: a.unit,
              gramsPerUnit: a.gramsPerUnit,
            })) && ok
        }
      }
    } else {
      ok = await submitOp('ingredient.create', { name: trimmedName, ...fields } satisfies IngredientCreatePayload)
    }

    setBusy(false)
    // Pantry is where the new/changed record actually shows up — both
    // entry points (the + menu and a Pantry row) land here on success.
    if (ok) navigate('/pantry')
    else setSaveError("Couldn't save — check your connection and try again.")
  }

  if (isEdit && status === 'loading') {
    return <p className="p-8 text-center text-sm font-semibold text-neutral-600">Loading…</p>
  }
  if (isEdit && status === 'offline') {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-28 text-center sm:px-6 lg:pt-8 lg:pb-10">
        <p className="text-sm font-semibold text-neutral-700">Editing an ingredient needs a connection.</p>
      </div>
    )
  }
  if (isEdit && status === 'error') {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="text-sm font-semibold text-neutral-700">Couldn't load this ingredient. Check your connection and try again.</p>
      </div>
    )
  }

  return (
    // `pb-28` reserves room for the fixed TabBar (its own height plus the
    // safe-area home-indicator strip it pads itself with) — the same
    // reservation every other mobile screen makes. Without it this form's
    // Save / Cancel row renders *underneath* the bar and can't be tapped,
    // which is exactly what shipped. `lg:pb-10` drops it again above
    // `lg:`, where TabBar is `lg:hidden` and DesktopNav is a side rail.
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-28 sm:px-6 lg:max-w-2xl lg:pt-8 lg:pb-10">
      <h1 className="text-xl font-medium text-neutral-800">{isEdit ? 'Edit ingredient' : 'Add an ingredient'}</h1>

      {saveError && <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{saveError}</p>}

      <Field label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ginger" className={inputClass} />
      </Field>

      {similarMatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent-300 bg-accent-50 p-3 text-sm text-neutral-800">
          <span>
            {similarMatch.kind === 'exact'
              ? `“${similarMatch.item.name}” already exists — edit it instead of adding a duplicate.`
              : `Similar to existing “${similarMatch.item.name}” — use that instead?`}
          </span>
          <button
            type="button"
            onClick={() => navigate(`/ingredients/${similarMatch.item.id}/edit`)}
            className="rounded-md border border-accent-300 bg-neutral-0 px-3 py-1.5 text-xs font-semibold text-accent-800 hover:border-accent-500"
          >
            Open “{similarMatch.item.name}”
          </button>
        </div>
      )}

      <Field label="Also called">
        <ChipInput
          values={aliases}
          onAdd={(v) => setAliases((prev) => [...prev, v])}
          onRemove={(v) => setAliases((prev) => prev.filter((a) => a !== v))}
          placeholder="e.g. scallion"
        />
      </Field>

      <Field label="Category" hint="Groups it on the Pantry screen.">
        <input
          list="ingredient-category-suggestions"
          value={ingredientType}
          onChange={(e) => setIngredientType(e.target.value)}
          placeholder="e.g. Vegetable"
          className={inputClass}
        />
        <datalist id="ingredient-category-suggestions">
          {categorySuggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>

      <Field label="Where we buy it">
        <select value={defaultStore} onChange={(e) => setDefaultStore(e.target.value)} className={inputClass}>
          <option value="">No usual store</option>
          {STORE_OPTIONS.map((store) => (
            <option key={store} value={store}>
              {formatStoreName(store)}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Aisle">
        <ChipInput
          values={groceryLocation}
          onAdd={(v) => setGroceryLocation((prev) => [...prev, v])}
          onRemove={(v) => setGroceryLocation((prev) => prev.filter((a) => a !== v))}
          placeholder="e.g. Produce"
        />
      </Field>

      <Field label="Preferred brand">
        <input
          value={preferredBrand}
          onChange={(e) => setPreferredBrand(e.target.value)}
          placeholder="e.g. Lay's — Barbecue"
          className={inputClass}
        />
      </Field>

      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-0.5 text-xs font-medium tracking-wide text-neutral-600 uppercase">When it goes on the list</legend>
        <label className="flex items-start gap-2.5 text-sm text-neutral-700">
          <input
            type="radio"
            name="sourcingType"
            checked={sourcingType === SOURCING_EXCEPTION}
            onChange={() => setSourcingType(SOURCING_EXCEPTION)}
            className="mt-0.5 h-4 w-4"
          />
          Only when a recipe needs it
        </label>
        <label className="flex items-start gap-2.5 text-sm text-neutral-700">
          <input
            type="radio"
            name="sourcingType"
            checked={sourcingType === SOURCING_STAPLE}
            onChange={() => setSourcingType(SOURCING_STAPLE)}
            className="mt-0.5 h-4 w-4"
          />
          Always — it's a staple we restock
        </label>
        {sourcingType === SOURCING_STAPLE && (
          <div className="pl-6.5">
            <Field label="How often we restock">
              <select value={usageFrequency} onChange={(e) => setUsageFrequency(e.target.value)} className={inputClass}>
                <option value="">—</option>
                {USAGE_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </fieldset>

      {/* Edit-only: `ingredient.set_never_purchase` needs a real
          `ingredientId`, which doesn't exist yet on the create path — see
          the module docblock. Same copy as IngredientDetailModal's
          EditPanel, deliberately, so the two surfaces agree. */}
      {isEdit && (
        <label className="flex items-start gap-2.5">
          <input type="checkbox" checked={neverPurchase} onChange={(e) => setNeverPurchase(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span className="text-sm text-neutral-700">
            Never buy this
            <span className="block text-xs text-neutral-600">Drops it from grocery lists and hides it from the Pantry screen.</span>
          </span>
        </label>
      )}

      {/* Phase E4 (§3.4.5): Nutrition & unit weights section */}
      {isEdit && (
        <details className="rounded-lg border border-neutral-200 bg-neutral-50/50 p-4">
          <summary className="cursor-pointer text-sm font-medium text-neutral-800">
            Nutrition (per 100 g)
          </summary>
          <div className="mt-4 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-neutral-600 uppercase">Source</span>
                <span className="inline-flex items-center rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs font-medium text-neutral-700">
                  {nutritionSource === 'usda_fdc'
                    ? `USDA #${nutritionFdcId ?? ''}`
                    : nutritionSource === 'label'
                    ? 'Label'
                    : 'Manual'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearNutrition}
                className="text-xs font-medium text-neutral-600 hover:text-neutral-900 hover:underline"
              >
                Clear
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Calories (kcal)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={kcal}
                  onChange={(e) => {
                    setKcal(e.target.value)
                    setNutritionCleared(false)
                  }}
                  placeholder="0"
                  className={inputClass}
                />
              </Field>
              <Field label="Protein (g)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={protein}
                  onChange={(e) => {
                    setProtein(e.target.value)
                    setNutritionCleared(false)
                  }}
                  placeholder="0"
                  className={inputClass}
                />
              </Field>
              <Field label="Carbs (g)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={carbs}
                  onChange={(e) => {
                    setCarbs(e.target.value)
                    setNutritionCleared(false)
                  }}
                  placeholder="0"
                  className={inputClass}
                />
              </Field>
              <Field label="Fat (g)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={fat}
                  onChange={(e) => {
                    setFat(e.target.value)
                    setNutritionCleared(false)
                  }}
                  placeholder="0"
                  className={inputClass}
                />
              </Field>
              <Field label="Fiber (g)">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={fiber}
                  onChange={(e) => {
                    setFiber(e.target.value)
                    setNutritionCleared(false)
                  }}
                  placeholder="0"
                  className={inputClass}
                />
              </Field>
            </div>

            <div className="border-t border-neutral-200 pt-4">
              <span className="text-xs font-medium tracking-wide text-neutral-600 uppercase">Unit weights</span>
              <p className="mt-0.5 text-xs text-neutral-500">Weight for non-mass units (used for nutrition math only).</p>

              {unitWeights.length > 0 && (
                <ul className="mt-2.5 flex flex-col gap-1.5">
                  {unitWeights.map((uw) => (
                    <li
                      key={uw.unit}
                      className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm text-neutral-800 border border-neutral-200"
                    >
                      <span>
                        1 {uw.unit} = <span className="font-medium">{uw.gramsPerUnit} g</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveUnitWeight(uw.unit)}
                        aria-label={`Remove weight for ${uw.unit}`}
                        className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex items-end gap-2">
                <div className="flex-1">
                  <span className="block text-xs text-neutral-500 mb-1">Unit</span>
                  <input
                    type="text"
                    placeholder="e.g. clove or cup"
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="w-28">
                  <span className="block text-xs text-neutral-500 mb-1">Grams (g)</span>
                  <input
                    type="number"
                    step="any"
                    min="0.1"
                    placeholder="e.g. 3"
                    value={newGrams}
                    onChange={(e) => setNewGrams(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddUnitWeight}
                  disabled={!newUnit.trim() || !newGrams || parseFloat(newGrams) <= 0}
                  className="shrink-0 rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700 disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </div>
          </div>
        </details>
      )}

      {isEdit && (
        <details className="rounded-lg border border-neutral-200 bg-neutral-50/50 p-4">
          <summary className="cursor-pointer text-sm font-medium text-neutral-800">
            Merge into another ingredient
          </summary>
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-xs text-neutral-600">
              Deletes "{name.trim() || 'this ingredient'}" and repoints its recipes onto the ingredient you pick. Can't be undone.
            </p>
            {!mergeTarget ? (
              <>
                <input
                  type="search"
                  value={mergeQuery}
                  onChange={(e) => setMergeQuery(e.target.value)}
                  placeholder="Search for an ingredient…"
                  className={inputClass}
                />
                {mergeQuery.trim().length > 0 && mergeQuery.trim().length < 2 && (
                  <p className="text-xs text-neutral-600">Keep typing…</p>
                )}
                {mergeResults.length > 0 && (
                  <ul className="flex flex-col divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-neutral-0 px-3">
                    {mergeResults.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => setMergeTarget(r)}
                          className="block min-h-11 w-full py-2 text-left text-sm text-neutral-800 hover:bg-neutral-50"
                        >
                          {r.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-accent-200 bg-accent-50 p-3 text-xs text-accent-800">
                <p>
                  Merge "{name.trim() || 'this ingredient'}" into "{mergeTarget.name}"? Recipes using{' '}
                  {name.trim() || 'this ingredient'} keep their amounts but will show "{mergeTarget.name}" instead. This
                  can't be undone.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setMergeTarget(null)}
                    className="min-h-11 rounded-md px-3 py-2 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={merging}
                    onClick={confirmMerge}
                    className="min-h-11 rounded-md bg-accent-700 px-3 py-2 text-xs font-medium text-white hover:bg-accent-800 disabled:opacity-50"
                  >
                    {merging ? 'Merging…' : "Merge — can't be undone"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </details>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy || !name.trim() || isExactDuplicate}
          className="rounded-lg bg-accent-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
        >
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Add ingredient'}
        </button>
        <button type="button" onClick={() => navigate('/pantry')} className="py-2.5 text-sm text-neutral-600 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  )
}
