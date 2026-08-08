/**
 * Phase 4 follow-up regression: a real phone photo was rejected outright
 * because `canvas.toDataURL('image/webp', …)` silently falls back to
 * lossless PNG on some browsers (src/lib/photo.ts). The fix reads the real
 * format off each variant's `data:image/…` prefix instead of assuming webp,
 * and stores it as R2 metadata so it's served honestly (routes/images.ts).
 * These tests assert the server side of that contract.
 */
import { describe, expect, it } from 'vitest'
import { addRecipePhoto } from './photos'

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
})
