import type { ReactNode } from 'react'
import { getCuisineFlag } from './BlendIcons'

/**
 * §9.5 point 3: "Anything unmatched gets a clean typographic placeholder
 * card." 146 of 232 recipes currently have no photo — not an edge case,
 * the majority of a photo-forward grid, so it has to read as calm and
 * intentional rather than a broken-image state.
 *
 * HISTORY, kept because this file has reversed direction twice and the
 * reasoning matters more than the current code:
 *
 *  1. Phase 1 shipped a purely typographic placeholder — no icon, no
 *     illustration, no per-recipe color — on the reasoning that decorating
 *     the gap would make an honest to-do look like a design choice.
 *  2. Reversed on direct user feedback (2026-08-17): "using the recipes
 *     page without images is becoming a little tiresome." With 146/232
 *     tiles sharing one flat rectangle the grid wasn't scannable, so each
 *     photo-less recipe got a deterministic tint hashed from its own title.
 *  3. The Blend redesign (2026-08-18) keeps that deterministic-tint idea
 *     and gives it a real form: a saturated tile with a soft organic blob
 *     carrying the recipe's initial, and the cuisine overprinted along the
 *     bottom in white. Same hash, same "same recipe, same art, forever"
 *     guarantee — the art is now a positive element rather than an
 *     apology for a missing photo.
 *
 * CONTRAST. Blend's canvas paired white overprint text directly against
 * six tile tints, two of which (#8fa073, #7a8a5e) measure 2.82:1 and
 * 3.73:1 against white — under even WCAG's 3:1 graphical floor in the
 * first case. Rather than drop those tints, every tile (art or photo)
 * carries a bottom scrim gradient to rgba(32,30,29,.55), which takes the
 * worst case to 7.3:1 and — the reason it's applied to photos too — makes
 * the cuisine label legible over an arbitrary photograph, which no fixed
 * text color can promise on its own.
 *
 * Each variant's blob ink is the darkest step of its own color family
 * rather than the tile tint, so the initial clears 3:1 on the pale blob in
 * every case (measured: 4.07:1 terracotta, 4.24:1 sage-500, 4.42:1
 * neutral, 5.48:1 deep terracotta, 5.50:1 deep sage). The initial is
 * `aria-hidden` — the recipe's real title always sits adjacent — so it is
 * a graphic under WCAG, not text.
 */

interface ArtVariant {
  /** Tile background — the saturated ground the blob sits on. */
  tile: string
  /** Blob background — the pale step of the same family. */
  blob: string
  /** Blob initial + the small-thumbnail text color. */
  ink: string
  /** Row-avatar background, which carries a white initial rather than ink. */
  row: string
}

/**
 * Six variants, alternating the two accent families with one cool neutral
 * — enough spread that adjacent grid cards never read as a repeat, few
 * enough that a scrolling library doesn't turn into a rainbow.
 *
 * `row` is a separate value from `tile` for one reason: a row avatar
 * carries a WHITE initial, and two of the tile tints (#8fa073, #c67139)
 * measure under 3:1 against white. Those two rows step down to the
 * text-bearing siblings defined in index.css (#67754b, kept #c67139 at
 * 3.61:1 which clears the graphical floor) so no avatar in the app
 * renders an illegible letter.
 */
const VARIANTS: ArtVariant[] = [
  { tile: '#7a8a5e', blob: '#e9efe0', ink: '#56633f', row: '#7a8a5e' },
  { tile: '#c67139', blob: '#f6e3d7', ink: '#8c491a', row: '#c67139' },
  { tile: '#56633f', blob: '#e9efe0', ink: '#56633f', row: '#56633f' },
  { tile: '#8c491a', blob: '#f6e3d7', ink: '#8c491a', row: '#8c491a' },
  { tile: '#6f6b6b', blob: '#ececeb', ink: '#2d2b2b', row: '#6f6b6b' },
  { tile: '#8fa073', blob: '#e9efe0', ink: '#56633f', row: '#67754b' },
]

/** The canvas's two blob silhouettes, alternating by variant index so a
 * grid never shows the same shape twice in a row. Odd indices are plain
 * circles; even indices get the lopsided organic form that gives the
 * direction its name. */
const BLOB_RADII = ['48% 52% 44% 56% / 56% 44% 56% 44%', '999px']

/** Deterministic djb2-style string hash — not cryptographic, doesn't need
 * to be. It only has to land on the same variant for the same title so a
 * recipe's art never changes between renders, page loads, or grid
 * positions. */
function hashTitle(title?: string | null): number {
  const safe = typeof title === 'string' ? title : ''
  let hash = 5381
  for (let i = 0; i < safe.length; i++) {
    hash = (hash * 33) ^ safe.charCodeAt(i)
  }
  return hash >>> 0
}

export function recipeArtVariant(title?: string | null): ArtVariant & { index: number; radius: string } {
  const safe = typeof title === 'string' ? title : ''
  const index = hashTitle(safe) % VARIANTS.length
  return { ...VARIANTS[index], index, radius: BLOB_RADII[index % BLOB_RADII.length] }
}

/**
 * The variant's saturated tone, for a decorative accent rule.
 *
 * `row` rather than `tile`: two tile tints measure under 3:1 against white
 * and step down to a text-bearing sibling in `row`, so this is the one of
 * the two that is always safe to sit on the neutral-0 card ground. Used by
 * the compact list row's 4px leading edge, which replaced the 44px letter
 * blob — the colour survived the change, the footprint did not.
 */
export function recipeAccent(title?: string | null): string {
  return recipeArtVariant(title).row
}

/** Leading letter, skipping any non-alphabetic prefix so `"'Nduja Pasta"`
 * and `"5-Spice Chicken"` still land on a letter rather than punctuation
 * or a digit. Falls back to the raw first character when a title has no
 * letters at all, or '?' when empty/null. */
export function recipeInitial(title?: string | null): string {
  const safe = typeof title === 'string' ? title : ''
  const trimmed = safe.trim()
  const letter = trimmed.replace(/^[^A-Za-z]*/, '').charAt(0)
  return (letter || trimmed.charAt(0) || '?').toUpperCase()
}

/**
 * The bottom scrim every tile carries — see the contrast note in the file
 * header for why it's unconditional rather than art-only.
 */
const SCRIM = 'linear-gradient(to top, rgba(32,30,29,0.55) 0%, rgba(32,30,29,0.28) 40%, rgba(32,30,29,0) 72%)'

export function RecipePlaceholderArt({
  title,
  cuisine,
  compact = false,
}: {
  title: string
  cuisine: string | null
  /** Small square thumbnail contexts (48–56px) where a blob plus a
   * cuisine overprint can't render legibly. Falls back to the initial
   * alone on the pale blob color, taking the same deterministic variant so
   * a recipe reads as the same art wherever it appears. */
  compact?: boolean
}) {
  const variant = recipeArtVariant(title)
  const initial = recipeInitial(title)

  if (compact) {
    return (
      <div className="flex h-full w-full items-center justify-center" style={{ background: variant.blob }} aria-hidden>
        <span className="font-display text-lg leading-none" style={{ color: variant.ink }}>
          {initial}
        </span>
      </div>
    )
  }

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden"
      // `containerType` is on the tile, not the blob: the initial has to
      // scale with the tile's own width (a 2-up phone grid and a 5-up
      // desktop grid differ by more than 2x), and a container query unit
      // resolves against an ANCESTOR container — declaring it on the blob
      // itself would resolve against whatever is further up instead.
      style={{ background: variant.tile, containerType: 'inline-size' }}
    >
      <span
        aria-hidden
        className="font-display flex items-center justify-center"
        style={{
          width: '52%',
          height: '52%',
          borderRadius: variant.radius,
          background: variant.blob,
          color: variant.ink,
          fontSize: 'clamp(16px, 22cqw, 38px)',
        }}
      >
        {initial}
      </span>
      {cuisine && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2" style={{ background: SCRIM }} />
          <span className="absolute bottom-2 left-2.5 flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.11em] text-white uppercase">
            {getCuisineFlag(cuisine, { size: 14 })}
            <span>{cuisine}</span>
          </span>
        </>
      )}
    </div>
  )
}

/**
 * The artwork tile as Blend actually uses it across Home's pool, the
 * recipe grid and the pick board: a 4:3 tile showing the real photograph
 * when there is one and the placeholder art when there isn't, with the
 * cuisine overprinted the same way in both cases.
 *
 * That last part is the point of having this component at all rather than
 * branching at each call site — before Blend, a photographed recipe and an
 * unphotographed one showed their cuisine in two different places (over
 * the image vs. in the metadata line below), so a grid of mixed recipes
 * read as two different card designs interleaved.
 */
export function RecipeTile({
  title,
  cuisine,
  imageSrc,
  imageSrcSet,
  imageSizes,
  onImageError,
  children,
}: {
  title: string
  cuisine: string | null
  imageSrc?: string | null
  imageSrcSet?: string
  imageSizes?: string
  /** Called when the photo fails to load. Callers flip their own state and
   * pass `imageSrc: null` on the next render, which falls through to the
   * placeholder art this recipe would have had anyway — a broken-image
   * icon on the most-repeated element in a grid is worse than no photo. */
  onImageError?: () => void
  /** Overlay controls that sit on the tile itself — the pick board's
   * per-card reroll button is the only current user. */
  children?: ReactNode
}) {
  return (
    <div className="relative aspect-4/3 w-full overflow-hidden">
      {imageSrc ? (
        <>
          <img
            src={imageSrc}
            srcSet={imageSrcSet}
            sizes={imageSizes}
            alt=""
            loading="lazy"
            decoding="async"
            onError={onImageError}
            className="h-full w-full object-cover"
          />
          {cuisine && <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2" style={{ background: SCRIM }} />}
          {cuisine && (
            <span className="absolute bottom-2 left-2.5 flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.11em] text-white uppercase">{getCuisineFlag(cuisine, { size: 14 })}<span>{cuisine}</span></span>
          )}
        </>
      ) : (
        <RecipePlaceholderArt title={title} cuisine={cuisine} />
      )}
      {children}
    </div>
  )
}

/**
 * The row avatar — Blend's list rows (the pool, the freezer strip, the
 * recipe list view) lead with a 44px blob carrying the recipe's initial in
 * white rather than a cropped square thumbnail. A 44px crop of a finished
 * dish is mush at that size; a letter is legible, and it keeps a
 * photographed and an unphotographed recipe looking like the same app.
 */
export function RecipeBlob({ title, size = 44 }: { title?: string | null; size?: number }) {
  const variant = recipeArtVariant(title)
  return (
    <span
      aria-hidden
      className="font-display flex shrink-0 items-center justify-center text-white"
      style={{
        width: size,
        height: size,
        borderRadius: variant.radius,
        background: variant.row,
        fontSize: Math.round(size * 0.41),
      }}
    >
      {recipeInitial(title)}
    </span>
  )
}
