/**
 * GET /images/:pageId/:variant — streams a recipe image variant from R2.
 *
 * `images.r2_key` (D1) stores only the `recipes/<notion-page-id>` prefix
 * (scripts/images.ts); this route appends `/<variant>.webp` to resolve
 * the actual R2 object key, which is what let the three-variant scheme
 * (thumb/card/full) get added without a schema change.
 *
 * A 404 here is an expected, ordinary case — 107 of 232 recipes have no
 * cover at all (§4.4) — so the client is expected to fall back to a
 * placeholder card (§9.5 point 3) rather than treating this as an error.
 */
const VALID_VARIANTS = new Set(['thumb', 'card', 'full'])
const VALID_PAGE_ID = /^[a-zA-Z0-9_-]{1,128}$/

export async function getImage(bucket: R2Bucket, pageId: string, variant: string): Promise<Response> {
  if (!VALID_VARIANTS.has(variant)) {
    return new Response('Invalid variant', { status: 400 })
  }
  if (!VALID_PAGE_ID.test(pageId)) {
    return new Response('Invalid image id', { status: 400 })
  }

  const object = await bucket.get(`recipes/${pageId}/${variant}.webp`)
  if (!object) return new Response('Not found', { status: 404 })

  return new Response(object.body, {
    headers: {
      // Notion covers (scripts/images.ts) are always webp. User photos
      // (routes/photos.ts) may be jpeg on a browser whose canvas can't
      // encode webp — the real format is stored as R2 metadata at upload
      // time and served honestly here rather than assumed from the `.webp`
      // filename, which browsers ignore in favour of this header anyway.
      'Content-Type': object.httpMetadata?.contentType ?? 'image/webp',
      'X-Content-Type-Options': 'nosniff',
      // Images are content-addressed by page id + variant and never
      // change in place — a re-photograph (§9.5) creates a new page id
      // relationship via a fresh `images` row, it doesn't overwrite this
      // key. Safe to cache aggressively.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
}
