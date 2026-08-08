/**
 * Phase 4 follow-up regression: real phone photos were rejected outright.
 * Root cause — `canvas.toDataURL('image/webp', quality)` silently falls back
 * to lossless PNG (ignoring `quality`) on a browser whose canvas can't
 * encode webp, so every rung of the old quality ladder produced an
 * identical, far-too-big PNG. jsdom has no real canvas, so these tests stub
 * `document.createElement('canvas')` and `Image` to drive the encoding
 * *logic* (format detection, quality/width stepping, the hard-fail vs
 * best-effort split) deterministically — real-browser canvas behaviour
 * itself isn't something this environment can verify (see CookMode's wake
 * lock for the same category of limit).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Encodes a byte count as a base64 payload long enough to decode to it. */
function fakeDataUrl(format: string, byteCount: number): string {
  const rawLen = Math.max(4, Math.ceil((byteCount * 4) / 3))
  return `data:${format};base64,${'A'.repeat(rawLen)}`
}

interface FakeCanvas {
  width: number
  height: number
  getContext: (kind: string) => unknown
  toDataURL: (type: string, quality: number) => string
}

/**
 * Installs a fake `document.createElement('canvas')` and `Image`. `sizeAt`
 * decides, for a given (width, quality), how many bytes the "encode" should
 * produce — the thing each test actually cares about controlling.
 * `webpSupported` controls what the one-off 1×1 detection probe returns.
 */
function installCanvasMocks(opts: { webpSupported: boolean; sizeAt: (width: number, quality: number) => number }) {
  const originalCreateElement = document.createElement.bind(document)

  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return originalCreateElement(tag)
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => {} }),
      toDataURL: (type: string, quality: number) => {
        // The 1×1 format-detection probe (src/lib/photo.ts's supportedFormat)
        // — real webp support is a browser fact, not something under test.
        if (canvas.width === 1 && canvas.height === 1) {
          return opts.webpSupported ? 'data:image/webp;base64,AAAA' : 'data:image/png;base64,AAAA'
        }
        return fakeDataUrl(type, opts.sizeAt(canvas.width, quality))
      },
    }
    return canvas as unknown as HTMLCanvasElement
  }) as typeof document.createElement)

  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 4000
    naturalHeight = 3000
    set src(_v: string) {
      // Synchronous is fine here — nothing in photo.ts depends on decode
      // actually taking time, and it keeps the tests simple.
      this.onload?.()
    }
  }
  vi.stubGlobal('Image', FakeImage)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fake')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const FILE = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' })

describe('buildPhotoVariants', () => {
  it('falls back to jpeg when this browser’s canvas silently produces PNG for webp', async () => {
    // Every quality/width combo "produces" a small file — the point here is
    // only the chosen format, not the size-fitting logic.
    installCanvasMocks({ webpSupported: false, sizeAt: () => 5_000 })
    const { buildPhotoVariants } = await import('./photo')
    const variants = await buildPhotoVariants(FILE)
    expect(variants.thumb).toMatch(/^data:image\/jpeg;/)
    expect(variants.card).toMatch(/^data:image\/jpeg;/)
    expect(variants.full).toMatch(/^data:image\/jpeg;/)
  })

  it('stays on webp when the canvas genuinely supports it', async () => {
    installCanvasMocks({ webpSupported: true, sizeAt: () => 5_000 })
    const { buildPhotoVariants } = await import('./photo')
    const variants = await buildPhotoVariants(FILE)
    expect(variants.thumb).toMatch(/^data:image\/webp;/)
  })

  it('steps quality down until the thumb clears the 40 KB cap', async () => {
    // High quality is oversized; only the bottom two rungs fit.
    installCanvasMocks({
      webpSupported: true,
      sizeAt: (_width, quality) => (quality <= 0.34 ? 30_000 : 120_000),
    })
    const { buildPhotoVariants, MAX_THUMB_BYTES } = await import('./photo')
    const variants = await buildPhotoVariants(FILE)
    const bytes = Math.floor((variants.thumb.split(',')[1].length * 3) / 4)
    expect(bytes).toBeLessThanOrEqual(MAX_THUMB_BYTES)
  })

  it('steps the width down when no quality at 320px clears the cap', async () => {
    // 320px never fits at any quality; 256px does, even at top quality.
    installCanvasMocks({
      webpSupported: true,
      sizeAt: (width) => (width === 320 ? 200_000 : width === 288 ? 60_000 : 30_000),
    })
    const { buildPhotoVariants, MAX_THUMB_BYTES } = await import('./photo')
    const variants = await buildPhotoVariants(FILE)
    const bytes = Math.floor((variants.thumb.split(',')[1].length * 3) / 4)
    expect(bytes).toBeLessThanOrEqual(MAX_THUMB_BYTES)
  })

  it('throws a clear, actionable error rather than uploading an oversized thumb', async () => {
    // Nothing, at any width or quality, clears the cap — the genuinely
    // pathological case.
    installCanvasMocks({ webpSupported: true, sizeAt: () => 500_000 })
    const { buildPhotoVariants } = await import('./photo')
    await expect(buildPhotoVariants(FILE)).rejects.toThrow(/won't compress small enough/)
  })

  it('degrades card/full to the smallest attempt rather than throwing when their soft budget is missed', async () => {
    // Thumb (320px request path) fits fine; card/full never do, at any
    // quality — they must still return something instead of rejecting.
    installCanvasMocks({
      webpSupported: true,
      sizeAt: (width) => (width === 320 || width === 288 || width === 256 ? 10_000 : 5_000_000),
    })
    const { buildPhotoVariants } = await import('./photo')
    const variants = await buildPhotoVariants(FILE)
    expect(variants.card).toMatch(/^data:image\/webp;/)
    expect(variants.full).toMatch(/^data:image\/webp;/)
  })
})
