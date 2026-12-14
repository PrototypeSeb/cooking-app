/**
 * Phase 4 follow-up regression: a real phone photo was rejected outright
 * because `canvas.toDataURL('image/webp', …)` silently falls back to
 * lossless PNG on some browsers (src/lib/photo.ts). The fix reads the real
 * format off each variant's `data:image/…` prefix instead of assuming webp,
 * and stores it as R2 metadata so it's served honestly (routes/images.ts).
 * These tests assert the server side of that contract.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addRecipePhoto } from './photos'

afterEach(() => {
  vi.unstubAllGlobals()
})

interface PutCall {
  key: string
  contentType: string | undefined
  byteLength: number
}

function fakeBucket() {
  const puts: PutCall[] = []
  const bucket = {
    put: async (key: string, bytes: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) => {
      puts.push({ key, contentType: opts?.httpMetadata?.contentType, byteLength: bytes.byteLength })
    },
  }
  return { bucket: bucket as unknown as R2Bucket, puts }
}

function fakeDb(opts: { currentHero?: { id: number; source: string } | null } = {}) {
  const statements: string[] = []
  const db = {
    prepare: (sql: string) => ({
      bind: (..._args: unknown[]) => ({
        first: async <T>() => {
          statements.push(sql)
          if (/FROM recipes WHERE slug/.test(sql)) return { id: 1 } as unknown as T
          if (/FROM images WHERE recipe_id/.test(sql)) return (opts.currentHero ?? null) as unknown as T
          return null as unknown as T
        },
        run: async () => {
          statements.push(sql)
          return { results: [], success: true, meta: {} }
        },
      }),
    }),
    batch: async (stmts: unknown[]) => {
      statements.push(`batch(${stmts.length})`)
      return stmts.map(() => ({ results: [], success: true, meta: {} }))
    },
  }
  return { db: db as unknown as D1Database, statements }
}

// A tiny valid webp/jpeg isn't needed — decodeBase64 only cares about the
// `data:image/…` prefix and that atob() succeeds on the payload. A handful
// of base64 bytes exercises both.
const TINY_B64 = 'AAAA'

describe('addRecipePhoto', () => {
  it('stores a webp variant with an honest content type', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const body = {
      thumb: `data:image/webp;base64,${TINY_B64}`,
      card: `data:image/webp;base64,${TINY_B64}`,
      full: `data:image/webp;base64,${TINY_B64}`,
    }
    const res = await addRecipePhoto(db, bucket, 'test-slug', body)
    expect(res.status).toBe(200)
    expect(puts).toHaveLength(3)
    for (const put of puts) expect(put.contentType).toBe('image/webp')
  })

  it('stores a jpeg variant with an honest content type — the browser-without-webp-canvas case', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const body = {
      thumb: `data:image/jpeg;base64,${TINY_B64}`,
      card: `data:image/jpeg;base64,${TINY_B64}`,
      full: `data:image/jpeg;base64,${TINY_B64}`,
    }
    const res = await addRecipePhoto(db, bucket, 'test-slug', body)
    expect(res.status).toBe(200)
    expect(puts).toHaveLength(3)
    for (const put of puts) expect(put.contentType).toBe('image/jpeg')
  })

  it('treats a bare base64 string (no data: prefix) as webp for backwards compatibility', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const body = { thumb: TINY_B64, card: TINY_B64, full: TINY_B64 }
    const res = await addRecipePhoto(db, bucket, 'test-slug', body)
    expect(res.status).toBe(200)
    for (const put of puts) expect(put.contentType).toBe('image/webp')
  })

  it('rejects an unsupported image type rather than storing it silently', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const body = {
      thumb: `data:image/png;base64,${TINY_B64}`,
      card: `data:image/webp;base64,${TINY_B64}`,
      full: `data:image/webp;base64,${TINY_B64}`,
    }
    const res = await addRecipePhoto(db, bucket, 'test-slug', body)
    expect(res.status).toBe(400)
    expect(puts).toHaveLength(0)
  })

  it('still rejects an oversized thumbnail regardless of format', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    // 40 KB cap; ~60 KB of raw bytes base64-encoded comfortably exceeds it.
    const bigB64 = 'A'.repeat(90_000)
    const body = {
      thumb: `data:image/jpeg;base64,${bigB64}`,
      card: `data:image/jpeg;base64,${TINY_B64}`,
      full: `data:image/jpeg;base64,${TINY_B64}`,
    }
    const res = await addRecipePhoto(db, bucket, 'test-slug', body)
    expect(res.status).toBe(413)
    const parsed = (await res.json()) as { error: string }
    expect(parsed.error).toMatch(/Thumbnail too large/)
    expect(puts).toHaveLength(0)
  })

  it('404s for an unknown recipe slug before touching R2', async () => {
    const db = {
      prepare: () => ({ bind: () => ({ first: async () => null }) }),
      batch: async () => [],
    } as unknown as D1Database
    const { bucket, puts } = fakeBucket()
    const res = await addRecipePhoto(db, bucket, 'no-such-recipe', {
      thumb: `data:image/webp;base64,${TINY_B64}`,
      card: `data:image/webp;base64,${TINY_B64}`,
      full: `data:image/webp;base64,${TINY_B64}`,
    })
    expect(res.status).toBe(404)
    expect(puts).toHaveLength(0)
  })

  it('downloads and stores a remote image URL with isHero true', async () => {
    const { db, statements } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const imageBytes = new Uint8Array([10, 20, 30, 40])
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(imageBytes, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'https://example.com/scraped-hero.jpg',
      isHero: true,
    })

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith('https://example.com/scraped-hero.jpg', expect.any(Object))
    expect(puts).toHaveLength(3)
    for (const put of puts) {
      expect(put.contentType).toBe('image/jpeg')
      expect(put.byteLength).toBe(4)
    }
    expect(statements).toContain('batch(1)')
  })

  it('rejects an invalid or blocked host imageUrl with status 400', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'http://127.0.0.1/private.jpg',
      isHero: true,
    })

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(puts).toHaveLength(0)
  })

  it('rejects an unsupported remote image content-type with status 422', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/gif' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'https://example.com/animation.gif',
      isHero: true,
    })

    expect(res.status).toBe(422)
    const json = (await res.json()) as { error: string }
    expect(json.error).toMatch(/Unsupported image type "image\/gif"/)
    expect(puts).toHaveLength(0)
  })

  it('rejects an oversized remote image with status 413', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    // MAX_FULL_BYTES is 2 MB (2 * 1024 * 1024 = 2,097,152 bytes)
    const bigBytes = new Uint8Array(2 * 1024 * 1024 + 1024)
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(bigBytes, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'https://example.com/huge.jpg',
      isHero: true,
    })

    expect(res.status).toBe(413)
    const json = (await res.json()) as { error: string }
    expect(json.error).toMatch(/That photo is too large/)
    expect(puts).toHaveLength(0)
  })

  it('blocks SSRF redirects from a public URL to a private IP', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/internal-secret' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'https://example.com/redirect-to-local',
      isHero: true,
    })

    expect(res.status).toBe(400)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(puts).toHaveLength(0)
  })

  it('blocks IPv4-mapped IPv6 private hosts', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      imageUrl: 'http://[::ffff:127.0.0.1]/private.jpg',
      isHero: true,
    })

    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(puts).toHaveLength(0)
  })

  it('rejects an oversized base64 card image with status 413', async () => {
    const { db } = fakeDb()
    const { bucket, puts } = fakeBucket()
    // 512 KB cap on card; ~600 KB decoded base64 exceeds it
    const bigCardB64 = 'A'.repeat(820_000)
    const res = await addRecipePhoto(db, bucket, 'test-slug', {
      thumb: `data:image/webp;base64,${TINY_B64}`,
      card: `data:image/webp;base64,${bigCardB64}`,
      full: `data:image/webp;base64,${TINY_B64}`,
    })
    expect(res.status).toBe(413)
    expect(puts).toHaveLength(0)
  })
})
