/**
 * §6.3's "Add photo from phone camera or roll; any photo can be promoted to
 * hero", and the gallery behind the hero image.
 *
 * §9.5 is the reason this matters more than it looks: 146 of 232 recipes
 * render a typographic placeholder because free stock photography can't match
 * specific dishes, and the PRD's own conclusion is that "the in-app camera is
 * the real fix" (R2). This is that fix.
 *
 * The upload is not queued offline — see workers/api/src/routes/photos.ts.
 * Promoting to hero goes through the op log like every other mutation.
 */
import { useState } from 'react'
import { fetchRecipePhotos, imageUrl, submitOp, uploadRecipePhoto, type RecipePhoto } from '../lib/api'
import { buildPhotoVariants } from '../lib/photo'

export function PhotoStrip({ slug, onHeroChanged }: { slug: string; onHeroChanged: () => void }) {
  const [photos, setPhotos] = useState<RecipePhoto[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    try {
      setPhotos(await fetchRecipePhotos(slug))
    } catch {
      // A gallery that won't load is not worth an error state on a recipe
      // page — the hero image is served independently and still renders.
      setPhotos([])
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const variants = await buildPhotoVariants(file)
      await uploadRecipePhoto(slug, variants)
      await refresh()
      // The server promotes the first real photograph over an AI or stock
      // cover automatically (§9.5 point 5), so the hero may have changed
      // without an explicit promote.
      onHeroChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that photo.")
    }
    setBusy(false)
  }

  async function promote(photo: RecipePhoto) {
    if (photo.isHero) return
    setBusy(true)
    const ok = await submitOp('recipe.set_hero_image', { imageId: photo.id })
    if (ok) {
      await refresh()
      onHeroChanged()
    } else setError("Couldn't set that as the main photo.")
    setBusy(false)
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-neutral-700">Photos</h2>
        <label className="cursor-pointer text-sm font-medium text-accent-600 hover:underline">
          {busy ? 'Working…' : 'Add photo'}
          <input
            type="file"
            accept="image/*"
            // `capture` asks a phone for the camera directly rather than the
            // roll. Desktop browsers ignore it and show a file picker, which
            // is the right fallback — §6.3 asks for "camera or roll".
            capture="environment"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              void handleFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
      </div>

      {error && <p className="text-sm text-neutral-600">{error}</p>}

      {photos === null ? (
        <button type="button" onClick={() => void refresh()} className="self-start text-sm text-neutral-500 hover:underline">
          Show photos
        </button>
      ) : photos.length === 0 ? (
        <p className="text-sm text-neutral-400">No photos yet.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {photos.map((photo) => (
            <button
              key={photo.id}
              type="button"
              onClick={() => void promote(photo)}
              disabled={busy || photo.isHero}
              title={photo.isHero ? 'Main photo' : 'Make this the main photo'}
              className={`relative h-20 w-20 overflow-hidden rounded-lg border-2 ${
                photo.isHero ? 'border-accent-500' : 'border-transparent hover:border-neutral-300'
              }`}
            >
              <img src={imageUrl(photo.r2Key, 'thumb')} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
