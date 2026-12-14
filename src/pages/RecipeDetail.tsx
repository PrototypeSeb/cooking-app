import { useCallback, useEffect, useState } from 'react'
import type { MassDisplaySystem } from '../../shared/convert'
import { formatScaleFactor } from '../../shared/scale'
import { isSafeHttpUrl } from '../../shared/url'
import { fetchRecipeDetail, imageUrl, OfflineError, submitOp, UnauthorizedError, type RecipeDetail as RecipeDetailType, type RecipeIngredientView } from '../lib/api'
import { clearCachedRecipe } from '../lib/offline/cache'
import { canGoBack, Link, navigate } from '../router'
import { uniqueSlug } from '../lib/slug'
import { RecipePlaceholderArt } from '../components/RecipePlaceholderArt'
import { getCuisineFlag } from '../components/BlendIcons'
import { AddToPlanSheet } from '../components/AddToPlanSheet'
import { NutritionGapsSheet } from '../components/NutritionGapsSheet'
import { PhotoStrip } from '../components/PhotoStrip'
import { CookMode } from '../components/CookMode'
import { IngredientDetailModal } from '../components/IngredientDetailModal'
import { loadStoredMassDisplay, MeasurementsDrawer } from '../components/MeasurementsDrawer'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'

/**
 * Recipe Detail redesign (2026-08-20). Replaces the old two-column
 * amount|ingredient table for good — every recipe now gets ONE ingredient
 * surface: a flat, amount-less "Grocery items" bucket, same idea the
 * no-recipe-written case already used at a glance, generalized to every
 * recipe. Amounts live in the step text instead (see `EditRecipe.tsx` and
 * `recipe.replace_steps`, workers/api/src/import/steps.ts's `parseSteps`)
 * — Cook Mode gets them for free since it already renders `step.text`
 * verbatim. Servings scaling is retired with the table it lived in:
 * `recipe_ingredients.amount`/`unit` still exist and still feed
 * `grocery/generate.ts` exactly as before, this is a display-only change.
 * A chip for a linked ingredient stays tappable into §6.9's detail modal,
 * same as the old table's rows; deliberately ungrouped (no
 * `ingredient_group` sectioning) — "a simple bucket... at a glance", not
 * another table.
 */
function GroceryItemsBucket({ ingredients, onSelect }: { ingredients: RecipeIngredientView[]; onSelect: (ingredientId: number) => void }) {
  if (ingredients.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-x-1.5 gap-y-1 text-sm text-neutral-700">
      {ingredients.map((ing, i) => (
        <li key={i} className="flex items-center">
          {ing.ingredientId !== null ? (
            <button
              type="button"
              onClick={() => onSelect(ing.ingredientId!)}
              className="rounded-full border border-neutral-200 px-2.5 py-1.5 hover:border-accent-400 hover:text-accent-700"
            >
              {ing.name}
            </button>
          ) : (
            // A display-text-only line (the importer's escape hatch) has no
            // master row for §6.9's popup to show — stays plain, unstyled
            // as a "chip" so it doesn't look tappable when it isn't.
            <span className="px-1 py-1.5 text-neutral-600">{ing.name}</span>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * Fix A: prefers real in-app history (`window.history.back()`) so the user
 * lands back on whichever screen actually opened this recipe — Pick, Plan,
 * Home, or Library — rather than always landing on the library regardless
 * of where they came from. Falls back to the library route only when
 * `canGoBack()` (router.tsx) reports there's no in-app history to return
 * to: a deep link, a PWA home-screen launch straight into a recipe, or a
 * plain reload of this page.
 */
function handleBack() {
  if (canGoBack()) window.history.back()
  else navigate('/recipes')
}

/**
 * Floats over the hero image rather than sitting inline below it — the
 * user's complaint was specifically about needing to get back to Pick/Plan
 * *before* scrolling past the photo to find any other affordance.
 * `bg-black/50` + a white icon reads against both a real photo (any
 * brightness/color) and RecipePlaceholderArt's light neutral-100 card — an
 * outline-only button would wash out against the placeholder's pale
 * background. `h-11 w-11` (44px) matches the tap-target floor this
 * codebase already converged on elsewhere (see the servings +/- buttons
 * below, PlanEntryCard's kebab).
 *
 * No longer `lg:hidden` (2026-08-25): that assumed App.tsx always rendered
 * the library visibly beside the detail pane at `lg:`, making a back
 * control here redundant chrome. Recipes is now a full-width library with
 * detail opening as a centered peek dialog on top of it (App.tsx) — the
 * library is hidden behind that dialog, not sitting next to it, so this is
 * the peek's only visible close affordance. Same control, every
 * breakpoint, one behavior to reason about.
 */
function BackButton() {
  return (
    <button
      type="button"
      onClick={handleBack}
      aria-label="Back"
      className="absolute top-3 left-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/60"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M15 18l-6-6 6-6" />
      </svg>
    </button>
  )
}

/**
 * The ingredient chips themselves moved into the universal
 * `GroceryItemsBucket` below — this is just the explanatory note that used
 * to own them, now sitting beside the bucket instead of rendering it.
 */
function NoRecipeYet() {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-3.5">
      <p className="text-sm font-medium text-neutral-600">No recipe written yet</p>
      <p className="mt-1 text-sm text-neutral-700">This dish is on the list, but the steps and amounts haven't been written down.</p>
    </div>
  )
}

export function RecipeDetail({ slug, onUnauthorized }: { slug: string; onUnauthorized: () => void }) {
  const [recipe, setRecipe] = useState<RecipeDetailType | null | undefined>(undefined)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [addToPlanOpen, setAddToPlanOpen] = useState(false)
  const [addedConfirmation, setAddedConfirmation] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [cloneError, setCloneError] = useState<string | null>(null)
  const [cookModeOpen, setCookModeOpen] = useState(false)
  const [amountsOpen, setAmountsOpen] = useState(false)
  const [gapsSheetOpen, setGapsSheetOpen] = useState(false)
  const [scale, setScale] = useState(1)
  const [massDisplay, setMassDisplay] = useState<MassDisplaySystem>(() => loadStoredMassDisplay())
  const [ingredientModalId, setIngredientModalId] = useState<number | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  /**
   * Fix B: hard delete, with an explicit, informed override of CLAUDE.md's
   * "every destructive action is undoable" convention — see the
   * `recipe.delete` handler in workers/api/src/routes/ops.ts for the full
   * record of that decision. Requires `confirmingDelete` first (an in-page
   * panel below, not `window.confirm` or a typed-text challenge), and goes
   * through the ordinary op log like every other mutation on this page —
   * same idempotency, same offline-queue behavior as `handleClone` above.
   */
  async function handleDelete() {
    if (!recipe) return
    setDeleting(true)
    setDeleteError(null)
    const ok = await submitOp('recipe.delete', { recipeId: recipe.id })
    setDeleting(false)
    if (ok) {
      await clearCachedRecipe(slug).catch(() => {})
      navigate('/recipes')
    } else {
      setDeleteError("Couldn't delete that recipe.")
    }
  }

  /**
   * §6.8's clone & vary. Goes through the ordinary op log like every other
   * mutation — the server copies ingredients, steps (including all four of
   * §6.12b's timeline fields, which a clone dropping them would silently
   * degrade) and component links in one batch, correlating on the new slug.
   */
  async function handleClone() {
    if (!recipe) return
    setCloning(true)
    setCloneError(null)
    const slugForCopy = uniqueSlug(`${recipe.title} variation`)
    const ok = await submitOp('recipe.clone', {
      slug: slugForCopy,
      title: `${recipe.title} (variation)`,
      sourceRecipeId: recipe.id,
    })
    setCloning(false)
    if (ok) navigate(`/recipes/${slugForCopy}`)
    else setCloneError("Couldn't copy that one.")
  }

  /**
   * Re-reads the recipe after a photo action. `fetchRecipeDetail` writes
   * through to the offline cache, so the hero change reaches the cached copy
   * too rather than only this component's state.
   */
  function reloadAfterPhotoChange() {
    void fetchRecipeDetail(slug).then((r) => {
      if (r) setRecipe(r)
    })
  }

  const load = useCallback(() => {
    setRecipe(undefined)
    setError(false)
    setImageFailed(false)
    setAmountsOpen(false)
    setScale(1)
    fetchRecipeDetail(slug)
      .then((r) => {
        setRecipe(r)
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        // fetchRecipeDetail already tried the offline cache (populated for
        // the recipes in the pool only, §8.4) before rejecting — this
        // means genuinely nothing cached for this one, not a real failure.
        else if (err instanceof OfflineError) setError('offline')
        else setError('other')
      })
  }, [slug, onUnauthorized])

  useEffect(load, [load])

  if (error === 'offline') {
    return (
      <p className="p-6 text-center text-sm text-neutral-700">
        This recipe isn't available offline — only the recipes in your pool are cached for the store.
      </p>
    )
  }
  if (error === 'other') {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-700">Couldn't load this recipe.</p>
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
  if (recipe === undefined) {
    // Same reasoning as Plan/Grocery/RecipeLibrary's skeletons (Addendum 2,
    // docs/PROGRESS.md): a barely-visible "Loading…" reads as broken on a
    // slow connection, where this state shows far more often and longer.
    return (
      <div className="mx-auto w-full max-w-2xl pb-24 lg:pb-10" aria-busy="true" aria-label="Loading recipe">
        <div className="relative">
          <BackButton />
          <SkeletonBlock className="aspect-4/3 w-full sm:rounded-b-2xl" />
        </div>
        <div className="flex flex-col gap-4 px-4 pt-5 sm:px-6">
          <SkeletonText className="h-7 w-3/4" />
          <SkeletonText className="w-1/3" />
          <div className="flex flex-col gap-2 pt-2">
            <SkeletonText className="w-full" />
            <SkeletonText className="w-full" />
            <SkeletonText className="w-2/3" />
          </div>
        </div>
      </div>
    )
  }
  if (recipe === null) {
    return (
      <div className="p-6 text-center">
        <p className="text-sm text-neutral-700">Recipe not found.</p>
        <Link to="/recipes" className="mt-2 inline-block text-sm text-accent-800 hover:underline">
          Back to recipes
        </Link>
      </div>
    )
  }

  return (
    <article className="mx-auto w-full max-w-2xl pb-24 lg:pb-10">
      <div className="relative aspect-4/3 w-full overflow-hidden bg-neutral-100 sm:rounded-b-2xl">
        <BackButton />
        {recipe.heroImageKey && !imageFailed ? (
          <img
            // §8.4a: this box tops out at `max-w-2xl` (672px) even on
            // desktop/iPad — `full` (1280px, measured p50 ~132KB, p90
            // ~194KB across the real library) was fetched unconditionally,
            // including on a phone where the box is under 430px. `card`
            // (640px, ~69KB) covers the phone case at up to 2x DPR;
            // `srcSet` lets a wider/higher-DPR viewport still ask for
            // `full` rather than upscaling, so iPad/desktop don't lose
            // sharpness for the phone-focused default.
            src={imageUrl(recipe.heroImageKey, 'card')}
            srcSet={`${imageUrl(recipe.heroImageKey, 'card')} 640w, ${imageUrl(recipe.heroImageKey, 'full')} 1280w`}
            sizes="(min-width: 672px) 672px, 100vw"
            alt=""
            decoding="async"
            // A weak connection can fail this fetch outright (or the R2
            // object can genuinely 404) — falling through to the same
            // placeholder art an unphotographed recipe already uses beats
            // a broken-image icon on the hero, the single most prominent
            // element on the screen.
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <RecipePlaceholderArt title={recipe.title} cuisine={recipe.cuisine} />
        )}
      </div>

      <div className="flex flex-col gap-6 px-4 pt-5 sm:px-6">
        <header className="flex flex-col gap-2">
          {/* neutral-600, not -500: -500 measured ~3.6:1 against this
              background, under WCAG AA's 4.5:1. */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-600">
            {recipe.origin && (
              <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-medium text-neutral-600">{recipe.origin}</span>
            )}
            {recipe.cuisine && (
              <span className="inline-flex items-center gap-1.5">
                {getCuisineFlag(recipe.cuisine, { size: 16 })}
                <span>{recipe.cuisine}</span>
              </span>
            )}
            {recipe.cookTimeMinutes !== null && recipe.cookTimeMinutes > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{recipe.cookTimeMinutes} min</span>
              </>
            )}
            {/* Static, not the old +/- scaler — the redesign moved amounts
                into step prose, which can't recompute when this changes.
                A recipe states amounts for its own base serving count, same
                as a cookbook page. */}
            <span aria-hidden>·</span>
            <span className="tabular-nums">Serves {recipe.servings}</span>
          </div>
          <h1 className="text-2xl font-medium text-neutral-800">{recipe.title}</h1>
          {(recipe.sourceCitation || recipe.sourceUrl) && (
            <p className="text-sm text-neutral-600">
              Source:{' '}
              {recipe.sourceUrl && isSafeHttpUrl(recipe.sourceUrl) ? (
                <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-accent-800 hover:underline">
                  {recipe.sourceUrl}
                </a>
              ) : (
                (recipe.sourceCitation ?? recipe.sourceUrl)
              )}
            </p>
          )}
        </header>

        {/* Quiet per-serving macros line + coverage status (§6.13, D-36) */}
        {recipe.nutrition && (
          <div className="flex flex-col gap-1 text-sm">
            {recipe.nutrition.coverage.status === 'insufficient' ? (
              <button
                type="button"
                onClick={() => setGapsSheetOpen(true)}
                aria-label="Nutrition coverage: Not enough data yet. Tap to view gaps."
                className="group flex flex-wrap items-center gap-1.5 text-left text-neutral-600 hover:text-neutral-900"
              >
                <span className="font-medium text-neutral-700">Not enough data yet</span>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-0.5 text-xs text-neutral-500 group-hover:text-accent-800">
                  from {recipe.nutrition.coverage.counted} of {recipe.nutrition.coverage.eligible} ingredients
                  <span aria-hidden>›</span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setGapsSheetOpen(true)}
                aria-label="Nutrition: tap to view coverage and gaps"
                className="group flex flex-wrap items-center gap-x-2 gap-y-1 text-left text-neutral-700 hover:text-neutral-900"
              >
                <span className="tabular-nums font-normal text-neutral-800">
                  {recipe.nutrition.coverage.status === 'partial' ? '≈ ' : ''}
                  {recipe.nutrition.perServing.kcal.toLocaleString()} kcal · {recipe.nutrition.perServing.proteinG} g protein · {recipe.nutrition.perServing.carbsG} g carbs · {recipe.nutrition.perServing.fatG} g fat per serving
                </span>
                {recipe.nutrition.coverage.status === 'partial' ? (
                  <span className="inline-flex items-center gap-0.5 text-xs text-neutral-500 group-hover:text-accent-800">
                    from {recipe.nutrition.coverage.counted} of {recipe.nutrition.coverage.eligible} ingredients
                    <span aria-hidden>›</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-sage-50 px-2 py-0.5 text-[11px] font-medium text-sage-800">
                    100% data
                  </span>
                )}
              </button>
            )}
          </div>
        )}

        {/* R1's mitigation, made visible. Shown only when the recipe HAS
            content but hasn't been confirmed — 173 of 232 recipes are
            unverified, but those are the ones with no recipe written at all,
            which already say so plainly below. Badging all of them would be
            noise; badging a recipe whose quantities came from an importer or
            a generator is the actual signal. */}
        {!recipe.recipeVerified && recipe.hasRecipe && (
          <p className="rounded-lg border border-accent-300 bg-accent-50 p-3 text-sm text-accent-900">
            Unconfirmed draft — the quantities came from the source, not from cooking it. Worth checking as you go.
          </p>
        )}

        {/* py-3, not -2: these three are the highest-stakes taps on the
            screen (Add to plan / Cook / Clone), and measured 36-38px tall —
            under the 44px floor every other screen converged on this
            session. */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAddToPlanOpen(true)}
            className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800"
          >
            Add to plan
          </button>
          {/* §6.3's Cook Mode. Only offered when there are actually steps to
              walk through — 173 of 232 recipes have none, and a button that
              opens an empty full-screen reader is worse than no button. */}
          {recipe.steps.length > 0 && (
            <button
              type="button"
              onClick={() => setCookModeOpen(true)}
              className="rounded-lg border border-neutral-300 px-4 py-3 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
            >
              Cook
            </button>
          )}
          {/* In-app editing (EditRecipe.tsx) — title/ingredients/steps/
              components, the piece clone & vary never had: cloning makes a
              copy, this changes the copy (or the original) in place. */}
          <Link
            to={`/recipes/${slug}/edit`}
            className="rounded-lg border border-neutral-300 px-4 py-3 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            Edit
          </Link>
          {/* §6.8's clone & vary. `parent_recipe_id` preserves the lineage so
              variations stay discoverable from the original. */}
          <button
            type="button"
            disabled={cloning}
            onClick={handleClone}
            className="rounded-lg border border-neutral-300 px-4 py-3 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700 disabled:opacity-50"
          >
            {cloning ? 'Copying…' : 'Clone & vary'}
          </button>
          {addedConfirmation && <span className="text-sm text-accent-700">Added ✓</span>}
          {cloneError && <span className="text-sm text-neutral-600">{cloneError}</span>}
        </div>

        <PhotoStrip slug={slug} onHeroChanged={reloadAfterPhotoChange} />

        {recipe.components.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-neutral-700">Requires</h2>
            <div className="flex flex-col gap-2">
              {recipe.components.map((c) => (
                <Link
                  key={c.slug}
                  to={`/recipes/${c.slug}`}
                  className="flex items-center gap-3 rounded-lg border border-neutral-200 p-2.5 hover:border-neutral-300"
                >
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
                    {c.heroImageKey && <img src={imageUrl(c.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
                  </div>
                  <span className="text-sm text-neutral-700">{c.title}</span>
                  {!c.isRequired && <span className="ml-auto text-xs text-neutral-600">optional</span>}
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-neutral-700">Grocery items</h2>
            {recipe.hasRecipe && recipe.ingredients.length > 0 && (
              <button
                type="button"
                onClick={() => setAmountsOpen(true)}
                className="min-h-11 rounded-lg border border-neutral-300 px-3 py-2 text-xs font-medium text-neutral-700 tabular-nums hover:border-accent-400 hover:text-accent-700"
              >
                {Math.abs(scale - 1) > 0.005 ? `Amounts · ${formatScaleFactor(scale)}` : 'Amounts'}
              </button>
            )}
          </div>
          <GroceryItemsBucket ingredients={recipe.ingredients} onSelect={setIngredientModalId} />
          {!recipe.hasRecipe && <NoRecipeYet />}
        </section>

        {recipe.hasRecipe && (
          <>
            {recipe.steps.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="text-sm font-medium text-neutral-700">Steps</h2>
                <ol className="flex flex-col gap-3">
                  {recipe.steps.map((step) => (
                    <li key={step.stepNumber} className="flex gap-3 text-sm text-neutral-700">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-100 text-xs font-medium text-accent-700">
                        {step.stepNumber}
                      </span>
                      <span className="pt-0.5">
                        {step.partLabel && <span className="mr-1.5 font-medium text-neutral-800">{step.partLabel}:</span>}
                        {step.text}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {recipe.notes && (
              <section className="flex flex-col gap-2">
                <h2 className="text-sm font-medium text-neutral-700">Notes</h2>
                <p className="text-sm whitespace-pre-line text-neutral-600">{recipe.notes}</p>
              </section>
            )}
          </>
        )}

        {/* Fix B: deliberately last on the page and visually subordinate
            (no border/background until opened) — a destructive errand, not
            a peer of Add to plan / Cook / Clone above, where a mis-tap
            would be far more likely and far more costly. */}
        <section className="border-t border-neutral-100 pt-4">
          {confirmingDelete ? (
            <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              {/* Says the grocery-list part out loud rather than letting it
                  surprise the shopper: `grocery_items` has no recipe column
                  (migration 0003), so deleting a recipe removes its
                  `grocery_item_sources` rows but leaves any already-generated
                  line on the current list until the next "Rebuild from plan".
                  Self-healing, but not invisible — so it gets said. */}
              <p>
                Permanently delete "{recipe.title}"? This can't be undone, and it will also be removed from any meal
                plan it's currently in. Anything it already put on the grocery list stays there until you rebuild.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="rounded-md px-3 py-3 text-sm font-medium text-neutral-600 hover:bg-neutral-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="rounded-md bg-red-600 px-3 py-3 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleting ? 'Deleting…' : 'Delete recipe'}
                </button>
              </div>
              {deleteError && <p className="text-red-700">{deleteError}</p>}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              // neutral-600, not -400: -400 on this background measures
              // ~2.5:1, under WCAG AA's 4.5:1 — the same token fixed across
              // Home/Grocery/Pantry/RecipeDetail in the critique pass.
              // Subordinate to the primary actions by placement and weight,
              // not by being too faint to read.
              className="inline-flex min-h-11 items-center text-sm text-neutral-600 hover:text-red-600"
            >
              Delete recipe
            </button>
          )}
        </section>
      </div>

      {cookModeOpen && (
        <CookMode
          slug={recipe.slug}
          title={recipe.title}
          servings={recipe.servings}
          ingredients={recipe.ingredients}
          steps={recipe.steps}
          components={recipe.components}
          nutrition={recipe.nutrition}
          onClose={() => setCookModeOpen(false)}
        />
      )}

      {amountsOpen && (
        <MeasurementsDrawer
          ingredients={recipe.ingredients}
          baseServings={recipe.servings}
          scale={scale}
          onScaleChange={setScale}
          massDisplay={massDisplay}
          onMassDisplayChange={setMassDisplay}
          nutrition={recipe.nutrition}
          onClose={() => setAmountsOpen(false)}
        />
      )}

      {gapsSheetOpen && recipe.nutrition && (
        <NutritionGapsSheet
          recipeTitle={recipe.title}
          recipeSlug={recipe.slug}
          nutrition={recipe.nutrition}
          components={recipe.components}
          onClose={() => setGapsSheetOpen(false)}
        />
      )}

      {ingredientModalId !== null && <IngredientDetailModal ingredientId={ingredientModalId} onClose={() => setIngredientModalId(null)} />}

      {addToPlanOpen && (
        <AddToPlanSheet
          recipeId={recipe.id}
          mealType={recipe.mealType}
          components={recipe.components}
          onClose={() => setAddToPlanOpen(false)}
          onAdded={() => {
            setAddToPlanOpen(false)
            setAddedConfirmation(true)
            setTimeout(() => setAddedConfirmation(false), 3000)
          }}
        />
      )}
    </article>
  )
}
