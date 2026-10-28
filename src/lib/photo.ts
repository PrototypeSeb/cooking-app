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
 * Variants and widths deliberately match `scripts/images.ts`, so a user
 * photo is indistinguishable from a Notion cover to everything downstream —
 * same three names, same R2 key shape, same serving route.
 *
 * ## Real-photo bug fixed here (Phase 4 follow-up)
 *
 * `canvas.toDataURL('image/webp', quality)` silently falls back to lossless
 * PNG — no error, no warning — on a browser whose canvas can't encode webp,
 * and PNG ignores the `quality` argument entirely. On a phone without canvas
 * webp support, every rung of the old quality ladder produced byte-identical
 * PNG, and a 320px PNG of a real photo runs 200-400 KB against a 40 KB cap —
 * exactly the "Thumbnail too large" rejections real photos were hitting.
 * This was invisible in earlier testing because the verifying desktop
 * browser did encode webp.
 *
 * The fix is to detect what the browser actually produces (once, cheaply)
 * and fall back to jpeg — universally supported by `toDataURL`, and it
 * honours `quality` — rather than trust the requested mime type. Each
 * variant's data URL carries its own `data:image/…` prefix, so the server
 * reads the real format back off the bytes it's given instead of assuming
 * webp (routes/photos.ts).
 */

export interface PhotoVariants {
  thumb: string
  card: string
  full: string
}

const WIDTHS = { card: 640, full: 1280 } as const

/** Stepped down, in order, if 320px can't clear the thumb cap at any quality. */
const THUMB_WIDTHS = [320, 288, 256] as const

/** R11/§8.4. Matches scripts/images.ts and routes/photos.ts. */
export const MAX_THUMB_BYTES = 40 * 1024

// card/full have no server-enforced floor as tight as the thumb's, but a
// client-side soft budget keeps a slow kitchen wifi upload from having to
// carry a multi-MB PNG the old encoder could silently produce.
const MAX_CARD_BYTES = 250 * 1024
const MAX_FULL_BYTES = 1.5 * 1024 * 1024

/** Quality ladder, walked down only as far as needed to fit the cap. */
const QUALITY_STEPS = [0.82, 0.72, 0.62, 0.52, 0.42, 0.34, 0.28, 0.22]

function base64Bytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  const raw = comma === -1 ? dataUrl : dataUrl.slice(comma + 1)
  // Base64 encodes 3 bytes per 4 characters; padding chars aren't data.
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0
  return Math.floor((raw.length * 3) / 4) - padding
}

let cachedFormat: 'image/webp' | 'image/jpeg' | null = null

/**
 * Detects, once, whether this browser's canvas actually encodes webp — as
 * opposed to silently handing back PNG, which `toDataURL` does with no
 * signal that anything went wrong. jpeg is the fallback because every
 * browser's canvas supports it and honours the quality argument, unlike PNG.
 */
function supportedFormat(): 'image/webp' | 'image/jpeg' {
  if (cachedFormat) return cachedFormat
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const probeUrl = probe.toDataURL('image/webp', 0.5)
  cachedFormat = probeUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'
  return cachedFormat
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

interface Attempt {
  dataUrl: string
  bytes: number
  fits: boolean
}

/** Walks the quality ladder for one canvas, stopping as soon as one fits. */
function bestEncode(canvas: HTMLCanvasElement, format: string, maxBytes: number): Attempt {
  let smallest: Attempt | null = null
  for (const quality of QUALITY_STEPS) {
    const dataUrl = canvas.toDataURL(format, quality)
    const bytes = base64Bytes(dataUrl)
    if (smallest === null || bytes < smallest.bytes) smallest = { dataUrl, bytes, fits: bytes <= maxBytes }
    if (bytes <= maxBytes) return { dataUrl, bytes, fits: true }
  }
  return smallest!
}

/**
 * Thumb is the load-bearing variant (R11/§8.4) — it must fit, not just try
 * to. If the full quality ladder at 320px still doesn't clear the cap (a
 * genuinely pathological, very high-entropy photo), step the width down
 * before giving up, rather than uploading bytes the server will reject.
 */
function encodeThumb(img: HTMLImageElement, format: string): string {
  let smallest: Attempt | null = null
  for (const width of THUMB_WIDTHS) {
    const attempt = bestEncode(drawScaled(img, width), format, MAX_THUMB_BYTES)
    if (attempt.fits) return attempt.dataUrl
    if (smallest === null || attempt.bytes < smallest.bytes) smallest = attempt
  }
  throw new Error("That photo won't compress small enough for offline shopping — try again in better light, or a different photo.")
}

/**
 * card/full aren't the offline-critical variant, so a soft budget that can't
 * be met degrades to the smallest attempt rather than failing the whole
 * upload — same behaviour as the original `maxBytes: null` path, just with a
 * real target instead of accepting whatever the first quality step produced.
 */
function encodeBestEffort(img: HTMLImageElement, width: number, targetBytes: number, format: string): string {
  return bestEncode(drawScaled(img, width), format, targetBytes).dataUrl
}

/**
 * A camera/roll `File` in, three data URLs out (webp or jpeg, whichever this
 * browser's canvas actually produces), ready to POST to
 * `/api/recipes/:slug/photos`.
 */
export async function buildPhotoVariants(file: File): Promise<PhotoVariants> {
  const img = await loadImage(file)
  const format = supportedFormat()
  return {
    thumb: encodeThumb(img, format),
    card: encodeBestEffort(img, WIDTHS.card, MAX_CARD_BYTES, format),
    full: encodeBestEffort(img, WIDTHS.full, MAX_FULL_BYTES, format),
  }
}

/**
 * Phase E7: Prepares an image for Workers AI OCR by resizing to a maximum 1600px
 * dimension and encoding as a balanced JPEG or WebP data URL.
 */
export async function prepareOcrImage(file: File): Promise<string> {
  const img = await loadImage(file)
  const format = supportedFormat()
  const maxDim = 1600
  let targetWidth = img.naturalWidth || img.width
  let targetHeight = img.naturalHeight || img.height

  if (targetWidth > maxDim || targetHeight > maxDim) {
    if (targetWidth > targetHeight) {
      targetHeight = Math.round((targetHeight * maxDim) / targetWidth)
      targetWidth = maxDim
    } else {
      targetWidth = Math.round((targetWidth * maxDim) / targetHeight)
      targetHeight = maxDim
    }
  }

  const canvas = document.createElement('canvas')
  canvas.width = targetWidth
  canvas.height = targetHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not initialize canvas context for image processing.')
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight)
  return canvas.toDataURL(format, 0.85)
}
