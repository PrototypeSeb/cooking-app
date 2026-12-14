/**
 * POST /api/recipes/:slug/photos — §6.3's "Add photo from phone camera or
 * roll", and §9.5's real fix for a library where 146 of 232 recipes sit on a
 * typographic placeholder.
 *
 * ## Why this isn't an op
 *
 * Every mutation in this app goes through `POST /api/ops`, and that rule has
 * exactly one prior exception (`grocery-list/rebuild`, documented in
 * routes/grocery.ts). This is the second, for a concrete reason rather than
 * convenience: an op payload is JSON in a batched array, and image bytes are
 * neither small nor JSON-shaped. Queueing a few hundred KB of base64 per
 * photo into the offline outbox — which is replayed as one batched POST —
 * would put the §8.4 write queue's reliability at risk to save a round trip
 * on an action that is inherently online anyway (it needs R2).
 *
 * The *metadata* consequence of a photo — which one is the hero — IS an op
 * (`recipe.set_hero_image`), because that's small, conflict-prone and
 * exactly what the op log is for.
 *
 * ## Sizing
 *
 * The client resizes before uploading (src/lib/photo.ts): three variants
 * (webp, or jpeg as a fallback — see below) matching the existing pipeline's
 * thumb/card/full, with **thumb held under 40 KB**. That cap is not cosmetic — R11/§8.4 cache thumbnails for offline
 * shopping against Safari's ~50 MB ceiling, and a fat user photo would eat
 * the budget that the grocery list depends on. Enforced here too rather than
 * trusted from the client, since the client is the thing most likely to
 * change.
 *
 * ## Key scheme
 *
 * `recipes/user-<uuid>/{variant}.webp`, with `images.r2_key` holding just the
 * `recipes/user-<uuid>` prefix — identical in shape to what scripts/images.ts
 * writes for Notion covers, so `routes/images.ts` resolves it with no change
 * at all. Deliberately keyed on a fresh uuid rather than the recipe id, which
 * is NOT stable across `db:load` reruns (a lesson every phase since 1 has had
 * to respect), and not on a Notion page id, which imported recipes don't
 * have. The `.webp` in the key is now just a filename, not a promise about
 * the bytes — see the content-type note below.
 *
 * ## Real content type, not an assumed one
 *
 * The client (src/lib/photo.ts) detects whether this browser's canvas
 * actually encodes webp and falls back to jpeg when it doesn't — a real
 * phone photo was being silently re-encoded as an oversized PNG otherwise,
 * blowing the 40 KB cap on every attempt. Each variant arrives as a full
 * `data:image/webp;base64,…` or `data:image/jpeg;base64,…` URL, so the real
 * format is read off that prefix rather than assumed, and stored as R2
 * object metadata so `routes/images.ts` serves the honest `Content-Type`
 * (the key keeps its `.webp` name for both formats — harmless, since
 * browsers decode by the response header, not the URL).
 */

import { ImportFetchError, fetchPublicBytesCapped } from '../import/scrape'

const VARIANTS = ['thumb', 'card', 'full'] as const
type Variant = (typeof VARIANTS)[number]

/** R11/§8.4: offline thumbs are capped at 40 KB. Also enforced client-side. */
const MAX_THUMB_BYTES = 40 * 1024
/** Reasonable cap for 480–640px card images. */
const MAX_CARD_BYTES = 512 * 1024
/** A 1280px image well over this is not a photo, it's a mistake or an attack. */
const MAX_FULL_BYTES = 2 * 1024 * 1024

const ALLOWED_CONTENT_TYPES = new Set(['image/webp', 'image/jpeg'])

interface Decoded {
  bytes: Uint8Array
  contentType: string
}

function decodeBase64(input: string): Decoded {
  // Accepts either a bare base64 string (assumed webp, for backwards
  // compatibility with any client that predates format detection) or a full
  // `data:image/webp;base64,…` / `data:image/jpeg;base64,…` URL, reading the
  // real format off the prefix rather than assuming one.
  const comma = input.indexOf(',')
  const isDataUrl = input.startsWith('data:') && comma !== -1
  const raw = isDataUrl ? input.slice(comma + 1) : input
  const contentType = isDataUrl ? input.slice(5, input.indexOf(';', 5)) : 'image/webp'
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) throw new Error(`Unsupported image type "${contentType}".`)
  const binary = atob(raw)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { bytes, contentType }
}

export async function addRecipePhoto(db: D1Database, bucket: R2Bucket, slug: string, body: Record<string, unknown>): Promise<Response> {
  const recipe = await db.prepare(`SELECT id FROM recipes WHERE slug = ?;`).bind(slug).first<{ id: number }>()
  if (!recipe) return new Response('Recipe not found', { status: 404 })

  const prefix = `recipes/user-${crypto.randomUUID()}`

  if (typeof body.imageUrl === 'string' && body.imageUrl.trim().length > 0) {
    let fetched: { bytes: Uint8Array; contentType: string | null }
    try {
      fetched = await fetchPublicBytesCapped(body.imageUrl.trim(), {
        userAgent: 'cooking-app-photo-importer/1.0 (+household PWA)',
        accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
        maxBytes: MAX_FULL_BYTES,
      })
    } catch (err) {
      if (err instanceof ImportFetchError) {
        if (err.reason === 'invalid_url' || err.reason === 'blocked_host') {
          return Response.json({ error: err.message }, { status: 400 })
        }
        if (err.reason === 'too_large') {
          return Response.json({ error: 'That photo is too large.' }, { status: 413 })
        }
        if (err.reason === 'http_error') {
          return Response.json({ error: `Source image download failed${err.status ? ` (${err.status})` : ''}.` }, { status: 422 })
        }
        return Response.json({ error: 'Failed to download image from source URL.' }, { status: 422 })
      }
      return Response.json({ error: 'Failed to download image from source URL.' }, { status: 422 })
    }

    const rawContentType = fetched.contentType || 'image/jpeg'
    const contentType = rawContentType.split(';')[0].trim().toLowerCase()
    const allowed = new Set(['image/jpeg', 'image/jpg', 'image/webp', 'image/png'])
    if (!allowed.has(contentType)) {
      return Response.json({ error: `Unsupported image type "${contentType}".` }, { status: 422 })
    }

    const finalContentType = contentType === 'image/jpg' ? 'image/jpeg' : contentType
    await Promise.all(
      VARIANTS.map((v) => bucket.put(`${prefix}/${v}.webp`, fetched.bytes, { httpMetadata: { contentType: finalContentType } })),
    )
  } else {
    const decoded: Record<Variant, Decoded> = {} as Record<Variant, Decoded>
    for (const variant of VARIANTS) {
      const value = body[variant]
      if (typeof value !== 'string' || value.length === 0) {
        return Response.json({ error: `Missing image data for "${variant}".` }, { status: 400 })
      }
      try {
        decoded[variant] = decodeBase64(value)
      } catch {
        return Response.json({ error: `Couldn't read the ${variant} image.` }, { status: 400 })
      }
    }

    if (decoded.thumb.bytes.byteLength > MAX_THUMB_BYTES) {
      return Response.json(
        { error: `Thumbnail too large (${Math.round(decoded.thumb.bytes.byteLength / 1024)} KB). Offline shopping caps these at 40 KB.` },
        { status: 413 },
      )
    }
    if (decoded.card.bytes.byteLength > MAX_CARD_BYTES) {
      return Response.json(
        { error: `Card image too large (${Math.round(decoded.card.bytes.byteLength / 1024)} KB).` },
        { status: 413 },
      )
    }
    if (decoded.full.bytes.byteLength > MAX_FULL_BYTES) {
      return Response.json({ error: 'That photo is too large.' }, { status: 413 })
    }

    await Promise.all(
      VARIANTS.map((v) => bucket.put(`${prefix}/${v}.webp`, decoded[v].bytes, { httpMetadata: { contentType: decoded[v].contentType } })),
    )
  }

  const capturedBy = typeof body.capturedBy === 'number' ? body.capturedBy : null
  const now = new Date().toISOString()

  // §9.5 point 5: "Photos taken in-app always outrank stock and AI." A recipe
  // whose only cover is an AI or stock image gets its first real photograph
  // promoted to hero automatically — the honest default, and it saves a tap
  // on the one action that most improves the library.
  const currentHero = await db
    .prepare(`SELECT id, source FROM images WHERE recipe_id = ? AND is_hero = 1 LIMIT 1;`)
    .bind(recipe.id)
    .first<{ id: number; source: string }>()
  const isHeroExplicit = typeof body.isHero === 'boolean' ? body.isHero : null
  const shouldPromote =
    isHeroExplicit !== null
      ? isHeroExplicit
      : currentHero === null || currentHero.source === 'ai' || currentHero.source === 'stock' || currentHero.source === 'placeholder'

  const statements: D1PreparedStatement[] = []
  if (shouldPromote && currentHero !== null) {
    statements.push(db.prepare(`UPDATE images SET is_hero = 0 WHERE recipe_id = ?;`).bind(recipe.id))
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO images (recipe_id, r2_key, is_hero, source, captured_by, captured_at)
         VALUES (?, ?, ?, 'user_photo', ?, ?);`,
      )
      .bind(recipe.id, prefix, shouldPromote ? 1 : 0, capturedBy, now),
  )
  await db.batch(statements)

  return Response.json({ r2Key: prefix, isHero: shouldPromote })
}

interface PhotoRow {
  id: number
  r2_key: string
  is_hero: number
  source: string
  captured_at: string | null
}

/** §6.3: "tap → gallery of all photos for that dish". */
export async function getRecipePhotos(db: D1Database, slug: string): Promise<Response> {
  const recipe = await db.prepare(`SELECT id FROM recipes WHERE slug = ?;`).bind(slug).first<{ id: number }>()
  if (!recipe) return new Response('Recipe not found', { status: 404 })

  const res = await db
    .prepare(`SELECT id, r2_key, is_hero, source, captured_at FROM images WHERE recipe_id = ? ORDER BY is_hero DESC, id DESC;`)
    .bind(recipe.id)
    .all<PhotoRow>()

  return Response.json({
    photos: res.results.map((r) => ({
      id: r.id,
      r2Key: r.r2_key,
      isHero: r.is_hero === 1,
      source: r.source,
      capturedAt: r.captured_at,
    })),
  })
}
