import { useState } from 'react'
import { imageUrl, type RecipeSummary } from '../lib/api'
import { Link } from '../router'
import { RecipePlaceholderArt } from './RecipePlaceholderArt'

export function RecipeCard({ recipe }: { recipe: RecipeSummary }) {
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <Link
      to={`/recipes/${recipe.slug}`}
      className="group flex flex-col overflow-hidden rounded-xl bg-neutral-0 shadow-sm shadow-neutral-900/5 ring-1 ring-neutral-200 transition-shadow hover:shadow-md hover:shadow-neutral-900/10"
    >
      <div className="relative aspect-4/3 w-full overflow-hidden bg-neutral-100">
        {/* PRD §6.2: "recipe_verified = false renders a subtle 'AI draft'
            marker" — spec'd for the library grid, but until now only
            existed one screen later on Recipe Detail. Same condition as
            that badge (RecipeDetail.tsx): only recipes that HAVE content
            but aren't confirmed. The 173 with no recipe at all already say
            so via the line below; badging those too would just be noise. */}
        {!recipe.recipeVerified && recipe.hasRecipe && (
          <span className="absolute top-2 left-2 z-10 rounded-full border border-amber-300 bg-amber-50/95 px-2 py-0.5 text-[10px] font-medium text-amber-800 backdrop-blur-sm">
            Draft
          </span>
        )}
        {recipe.heroImageKey && !imageFailed ? (
          <img
            // §8.4a: this tile renders at well under 200px on a phone — the
            // 640px `card` variant (measured p50 ~69KB across the real
            // library) was ~3.6x the bytes the 320px `thumb` variant
            // (~19KB) needs there. `srcSet`/`sizes` let a wider viewport
            // (tablet/desktop grid columns) still ask for `card` rather
            // than upscaling a 320px image, so this isn't a quality
            // trade-off, just not fetching more than the layout can show.
            src={imageUrl(recipe.heroImageKey, 'thumb')}
            srcSet={`${imageUrl(recipe.heroImageKey, 'thumb')} 320w, ${imageUrl(recipe.heroImageKey, 'card')} 640w`}
            sizes="(min-width: 1024px) 180px, (min-width: 640px) 220px, 45vw"
            alt=""
            loading="lazy"
            decoding="async"
            // A failed/slow load on a weak connection otherwise shows a
            // broken-image icon on the single most repeated element in the
            // library grid — fall back to the same placeholder art an
            // unphotographed recipe already uses.
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <RecipePlaceholderArt title={recipe.title} cuisine={recipe.cuisine} />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 text-sm leading-snug font-medium text-neutral-800">{recipe.title}</h3>
        <div className="mt-auto flex items-center gap-2 pt-1 text-xs text-neutral-500">
          {recipe.cookTimeMinutes !== null ? (
            <span>{recipe.cookTimeMinutes} min</span>
          ) : (
            // neutral-600, not -400 — ~2.5:1 on neutral-0 fails WCAG AA;
            // this line is real information (cook time is unknown), not
            // decoration, and needs to read in bright kitchen/aisle light.
            <span className="text-neutral-600">Time unknown</span>
          )}
          {recipe.cuisine && (
            <>
              <span aria-hidden className="text-neutral-300">
                ·
              </span>
              <span className="truncate">{recipe.cuisine}</span>
            </>
          )}
        </div>
        {!recipe.hasRecipe && <span className="text-xs text-neutral-600 italic">No recipe written yet</span>}
      </div>
    </Link>
  )
}

/**
 * Dense one-row-per-recipe alternative to the card grid (Fix 3, user
 * request alongside the placeholder-art change): a photo-light library is
 * faster to scan as text than as a grid of mostly-identical tiles. Same
 * link target and the same metadata as `RecipeCard`, just laid out
 * horizontally with a small leading thumbnail that stays a supporting
 * element rather than the focus — the title is what's being scanned here,
 * so unlike the card it's never clamped/truncated.
 */
export function RecipeListRow({ recipe }: { recipe: RecipeSummary }) {
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <Link
      to={`/recipes/${recipe.slug}`}
      // min-h-11 (44px) is the ≥44px touch-target floor — with the
      // thumbnail, gap, and padding, real rows already clear that, but a
      // very short title (e.g. "Rice") shouldn't be allowed to shrink the
      // row below it.
      className="flex min-h-11 items-center gap-3 rounded-lg bg-neutral-0 p-2 ring-1 ring-neutral-200 transition-shadow hover:shadow-sm hover:shadow-neutral-900/10"
    >
      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-neutral-100">
        {recipe.heroImageKey && !imageFailed ? (
          <img
            src={imageUrl(recipe.heroImageKey, 'thumb')}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <RecipePlaceholderArt title={recipe.title} cuisine={recipe.cuisine} compact />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <h3 className="text-sm leading-snug font-medium text-neutral-800">{recipe.title}</h3>
          {/* Same condition as RecipeCard's overlay badge — see that
              component's comment. An overlay reads fine on a photo-sized
              tile; at 48px it would just cover the thumbnail, so this is
              an inline pill next to the title instead. */}
          {!recipe.recipeVerified && recipe.hasRecipe && (
            <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
              Draft
            </span>
          )}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500">
          {recipe.cookTimeMinutes !== null ? (
            <span>{recipe.cookTimeMinutes} min</span>
          ) : (
            <span className="text-neutral-600">Time unknown</span>
          )}
          {recipe.cuisine && (
            <>
              <span aria-hidden className="text-neutral-300">
                ·
              </span>
              <span>{recipe.cuisine}</span>
            </>
          )}
          {!recipe.hasRecipe && <span className="text-neutral-600 italic">No recipe written yet</span>}
        </div>
      </div>
    </Link>
  )
}
