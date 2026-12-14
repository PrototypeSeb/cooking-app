import { useState } from 'react'
import { imageUrl, submitOp, type RecipeSummary } from '../lib/api'
import { inferSlot, SLOT_SECTION_LABELS } from '../lib/slots'
import { Link } from '../router'
import { IconCheck, IconPlus, getCuisineFlag } from './BlendIcons'
import { recipeAccent, RecipeTile } from './RecipePlaceholderArt'

/**
 * Library cards, rebuilt for Blend (2026-08-18).
 *
 * The canvas puts the cuisine ON the artwork in white and moves the meal
 * type down into the metadata line where the cuisine used to sit. That
 * swap is the reason `RecipeTile` exists as a shared component — before
 * it, a photographed recipe and an unphotographed one showed their cuisine
 * in two different places, so a mixed grid read as two card designs
 * interleaved.
 *
 * ONE DELIBERATE DEPARTURE from the canvas. There, the whole card body is
 * an "add to the pool" button and there is no way to open the recipe at
 * all — the canvas has no detail screen to open. Here the card navigates
 * to the recipe (that's what a library is for, and the iPad master/detail
 * split in App.tsx depends on it), and "Add to plan" is its own
 * control inside the card. Both affordances the canvas implies survive;
 * neither one eats the other.
 *
 * That add is one tap, with no slot picker: the slot is inferred from
 * `meal_type` (lib/slots.ts) and the confirmation toast names the section
 * it landed in, so a wrong guess is visible immediately rather than
 * discovered later on the pool screen.
 */

function formatCookTimeMeta(minutes: number | null): string | null {
  if (minutes === null) return 'Time unknown'
  if (minutes <= 0) return null
  return `${minutes} min`
}

/** Shared by both layouts: fires `plan.add_entry` and reports what
 * happened in the caller's own words. Returns the section name so the
 * caller's toast can say "Added to Dinners" rather than a bare "Added". */
function useAddToPool(recipe: RecipeSummary, onAdded: (message: string, recipeId?: number) => void) {
  const [adding, setAdding] = useState(false)
  const [justAdded, setJustAdded] = useState(false)

  async function add() {
    setAdding(true)
    const slot = inferSlot(recipe.mealType, recipe.isComponent)
    const ok = await submitOp('plan.add_entry', { recipeId: recipe.id, slot, assignedDate: null })
    setAdding(false)
    if (ok) {
      setJustAdded(true)
      onAdded(`Added ${recipe.title} to ${SLOT_SECTION_LABELS[slot]}`, recipe.id)
    }
  }

  return { adding, justAdded, add }
}

export function RecipeCard({
  recipe,
  inPlan = false,
  onAdded,
}: {
  recipe: RecipeSummary
  inPlan?: boolean
  onAdded: (message: string, recipeId?: number) => void
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const { adding, justAdded, add } = useAddToPool(recipe, onAdded)
  const planned = inPlan || justAdded

  const meta = [recipe.mealType, formatCookTimeMeta(recipe.cookTimeMinutes)].filter(Boolean).join(' · ')

  return (
    <div className="flex flex-col overflow-hidden rounded-[28px] bg-neutral-0 shadow-sm shadow-neutral-900/8 transition-shadow hover:shadow-md hover:shadow-neutral-900/12 motion-reduce:transition-none">
      <Link to={`/recipes/${recipe.slug}`} className="block">
        <RecipeTile
          title={recipe.title}
          cuisine={recipe.cuisine}
          // §8.4a: this tile renders at well under 200px on a phone — the
          // 640px `card` variant (measured p50 ~69KB across the real
          // library) was ~3.6x the bytes the 320px `thumb` variant (~19KB)
          // needs there. `srcSet`/`sizes` let a wider viewport still ask
          // for `card` rather than upscaling a 320px image, so this isn't a
          // quality trade-off, just not fetching more than the layout shows.
          imageSrc={recipe.heroImageKey && !imageFailed ? imageUrl(recipe.heroImageKey, 'thumb') : null}
          imageSrcSet={
            recipe.heroImageKey && !imageFailed
              ? `${imageUrl(recipe.heroImageKey, 'thumb')} 320w, ${imageUrl(recipe.heroImageKey, 'card')} 640w`
              : undefined
          }
          // Updated 2026-08-25 alongside RecipeLibrary's grid going from a
          // narrow-pane `lg:grid-cols-2` (this hint's old 180px) to a
          // full-width `lg:grid-cols-3 xl:grid-cols-4` — see that file's
          // comment for why the pane went away. Re-measured live rather
          // than only computed: RecipeLibrary.tsx's comment has the
          // reasoning.
          imageSizes="(min-width: 1280px) 260px, (min-width: 1024px) 230px, (min-width: 640px) 220px, 45vw"
          onImageError={() => setImageFailed(true)}
        >
          {/* PRD §6.2: "recipe_verified = false renders a subtle 'AI draft'
              marker." Same condition as Recipe Detail's badge: only recipes
              that HAVE content but aren't confirmed. The 173 with no recipe
              at all already say so on the line below; badging those too
              would just be noise. */}
          {!recipe.recipeVerified && recipe.hasRecipe && (
            <span className="absolute top-2.5 left-2.5 rounded-full bg-neutral-0/95 px-2.5 py-1 text-[10px] font-extrabold tracking-wider text-accent-800 uppercase">
              Draft
            </span>
          )}
        </RecipeTile>
      </Link>

      <div className="flex flex-1 flex-col items-start gap-1.5 px-3 pt-2.5 pb-3">
        <Link to={`/recipes/${recipe.slug}`} className="text-[14px] leading-[1.28] font-bold text-pretty">
          {recipe.title}
        </Link>
        <span className="mt-auto text-[11.5px] font-semibold text-neutral-600">{meta}</span>
        {/* "No recipe written yet" used to sit here and on the list row.
            Removed 2026-09-10: it is true of ~130 of 253 recipes, so in a
            browse grid it is noise on half the screen rather than a signal,
            and it is not what you are deciding between while browsing.
            RecipeDetail still says it plainly (there it answers the
            question you just asked), and §7.1's honest-empty-state
            requirement is met there. */}
        <button
          type="button"
          onClick={add}
          disabled={adding || planned}
          className={`flex min-h-11 items-center gap-1.5 text-[12px] font-bold ${
            planned ? 'text-sage-800' : 'text-accent-800 disabled:opacity-50'
          }`}
        >
          {planned ? (
            <>
              <IconCheck size={13} strokeWidth={3.4} />
              In plan
            </>
          ) : (
            <>
              <IconPlus size={13} strokeWidth={3.4} />
              {adding ? 'Adding…' : 'Add to plan'}
            </>
          )}
        </button>
      </div>
    </div>
  )
}

/**
 * Dense one-row-per-recipe alternative to the card grid (user request
 * alongside the placeholder-art change): a photo-light library is faster to
 * scan as text than as a grid of mostly-identical tiles. Same link target
 * and metadata as `RecipeCard`. The title is what's being scanned here, so
 * unlike the card it's never clamped — and as of 2026-09-10 it gets the
 * width the letter blob used to take.
 */
export function RecipeListRow({
  recipe,
  inPlan = false,
  onAdded,
}: {
  recipe: RecipeSummary
  inPlan?: boolean
  onAdded: (message: string, recipeId?: number) => void
}) {
  const { adding, justAdded, add } = useAddToPool(recipe, onAdded)
  const planned = inPlan || justAdded

  const meta = [recipe.mealType, formatCookTimeMeta(recipe.cookTimeMinutes), recipe.cuisine].filter(Boolean).join(' · ')

  return (
    /* The 44px letter blob that used to lead this row is gone (2026-09-10).
       Sebastian's read: with titles like "Sheet-Pan Gochujang Salmon with
       Broccolini", a blob plus its gap was ~56px of the row's width spent
       on a letter the title already starts with — and the titles were
       wrapping to three lines because of it. The colour it carried moves to
       a 4px accent rule on the leading edge: same cuisine-derived hue, same
       scannability down a list, ~52px cheaper. The add button stays on the
       right so the tap target does not move. */
    <li className="flex items-stretch gap-0 overflow-hidden rounded-[24px] bg-neutral-0 shadow-sm shadow-neutral-900/8 transition-shadow hover:shadow-md hover:shadow-neutral-900/12 motion-reduce:transition-none">
      <span aria-hidden className="w-1 shrink-0" style={{ backgroundColor: recipeAccent(recipe.title) }} />
      <Link to={`/recipes/${recipe.slug}`} className="flex min-w-0 flex-1 items-center py-2 pl-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[14.5px] leading-[1.3] font-bold text-pretty">{recipe.title}</span>
            {/* Same condition as the card's overlay badge. An overlay reads
                fine on a photo-sized tile; next to a 44px blob it would
                cover it, so this is an inline pill instead. */}
            {!recipe.recipeVerified && recipe.hasRecipe && (
              <span className="shrink-0 rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-extrabold tracking-wider text-accent-800 uppercase">
                Draft
              </span>
            )}
          </span>
          <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-neutral-600">
            {recipe.cuisine && getCuisineFlag(recipe.cuisine, { size: 14 })}
            <span>{meta}</span>
          </span>
        </span>
      </Link>
      <button
        type="button"
        onClick={add}
        disabled={adding || planned}
        aria-label={planned ? `${recipe.title} is in the plan` : `Add ${recipe.title} to plan`}
        className={`m-1 flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-full ${
          planned ? 'bg-sage-100 text-sage-800' : 'bg-neutral-50 text-accent-800 disabled:opacity-50'
        }`}
      >
        {planned ? <IconCheck size={16} strokeWidth={3.2} /> : <IconPlus size={18} strokeWidth={3.2} />}
      </button>
    </li>
  )
}
