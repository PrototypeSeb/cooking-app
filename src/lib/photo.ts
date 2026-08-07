/**
 * §6.3's "Add photo from phone camera or roll" — resizing, client-side.
 *
 * ## Why the client resizes
 *
 * A modern phone photo is 3-6 MB. Cloudflare Workers have no image
 * processing without the paid Images product, and this project's whole
 * infrastructure argument (§8.2) is that it runs on free tiers. The browser
 * already has a perfectly good resizer in `<canvas>`, and doing it here also
 * means the 4 MB that never leaves the phone is 4 MB not spent on a kitchen
 * wifi upload.
 *
 * ## The 40 KB thumb cap is load-bearing, not cosmetic
 *
 * R11/§8.4: offline shopping caches thumbnails against Safari's ~50 MB
 * ceiling, and blowing that budget starts evicting the cache the grocery
 * list depends on at the store. `scripts/images.ts` solved this for the 86
 * Notion covers by stepping quality down until the file fits; this does the
 * same thing for user photos, for the same reason. The server independently
 * enforces the cap too (routes/photos.ts) rather than trusting this code.
 *
 * Variants and widths deliberately match `scripts/images.ts` exactly, so a
 * user photo is indistinguishable from a Notion cover to everything
 * downstream — same three names, same R2 key shape, same serving route.
 */

export interface PhotoVariants {
  thumb: string
  card: string
  full: string
}

const WIDTHS = { thumb: 320, card: 640, full: 1280 } as const

/** R11/§8.4. Matches scripts/images.ts and routes/photos.ts. */
export const MAX_THUMB_BYTES = 40 * 1024

/** Quality ladder, walked down only as far as needed to fit the cap. */
const QUALITY_STEPS = [0.82, 0.72, 0.62, 0.52, 0.42, 0.34]

function base64Bytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  const raw = comma === -1 ? dataUrl : dataUrl.slice(comma + 1)
  // Base64 encodes 3 bytes per 4 characters; padding chars aren't data.
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0
  return Math.floor((raw.length * 3) / 4) - padding
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("That file doesn't look like an image."))
      img.src = url
    })
    return img
  } finally {
    // Revoking immediately is safe: decoding has already finished by the time
    // onload fires, and leaking object URLs on a screen someone might use
    // several times in a row adds up.
    URL.revokeObjectURL(url)
  }
}

function drawScaled(img: HTMLImageElement, targetWidth: number): HTMLCanvasElement {
  // Never upscale — a 200px photo blown up to 1280 is bigger, slower and no
  // more detailed.
  const scale = Math.min(1, targetWidth / img.naturalWidth)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error("This browser can't process images.")
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * Encodes to webp, stepping quality down until it fits `maxBytes`. Returns
 * the smallest attempt even if nothing fits, so a pathological photo
 * degrades in quality rather than failing outright — the server's cap is the
 * backstop that actually rejects.
 */
function encode(canvas: HTMLCanvasElement, maxBytes: number | null): string {
  let smallest = canvas.toDataURL('image/webp', QUALITY_STEPS[0])
  if (maxBytes === null) return smallest

  for (const quality of QUALITY_STEPS) {
    const attempt = canvas.toDataURL('image/webp', quality)
    if (base64Bytes(attempt) <= base64Bytes(smallest)) smallest = attempt
    if (base64Bytes(attempt) <= maxBytes) return attempt
  }
  return smallest
}

/**
 * A camera/roll `File` in, three webp data URLs out, ready to POST to
 * `/api/recipes/:slug/photos`.
 */
export async function buildPhotoVariants(file: File): Promise<PhotoVariants> {
  const img = await loadImage(file)
  return {
    thumb: encode(drawScaled(img, WIDTHS.thumb), MAX_THUMB_BYTES),
    card: encode(drawScaled(img, WIDTHS.card), null),
    full: encode(drawScaled(img, WIDTHS.full), null),
  }
}
