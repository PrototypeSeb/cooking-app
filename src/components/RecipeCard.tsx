import { imageUrl, type RecipeSummary } from '../lib/api'
import { Link } from '../router'
import { RecipePlaceholderArt } from './RecipePlaceholderArt'

export function RecipeCard({ recipe }: { recipe: RecipeSummary }) {
  return (
    <Link
      to={`/recipes/${recipe.slug}`}
      className="group flex flex-col overflow-hidden rounded-xl bg-neutral-0 shadow-sm shadow-neutral-900/5 ring-1 ring-neutral-200 transition-shadow hover:shadow-md hover:shadow-neutral-900/10"
    >
      <div className="aspect-4/3 w-full overflow-hidden bg-neutral-100">
        {recipe.heroImageKey ? (
          <img
            src={imageUrl(recipe.heroImageKey, 'card')}
            alt=""
            loading="lazy"
            decoding="async"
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
            <span className="text-neutral-400">Time unknown</span>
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
        {!recipe.hasRecipe && <span className="text-xs text-neutral-400 italic">No recipe written yet</span>}
      </div>
    </Link>
  )
}
