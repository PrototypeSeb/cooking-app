import { describe, expect, it } from 'vitest'
import {
  tokenizeTitle,
  scoreCandidate,
  isAcceptableLicense,
  extractImageFromHtml,
  looksLikeNonPhoto,
  buildDishCoreQuery,
  buildFallbackQuery,
  withTimeout,
} from './source-images.ts'

describe('tokenizeTitle', () => {
  it('lowercases and strips punctuation', () => {
    expect(tokenizeTitle('Cajun Chicken Pasta')).toEqual(['cajun', 'chicken', 'pasta'])
  })

  it('drops stopwords and unit words', () => {
    expect(tokenizeTitle('Butternut Squash Soup with Chicken Sausage')).toEqual([
      'butternut', 'squash', 'soup', 'chicken', 'sausage',
    ])
    expect(tokenizeTitle('2 cups of Rice')).toEqual(['rice'])
  })

  it("handles an apostrophe title like Top O' The Mornin'", () => {
    expect(tokenizeTitle("Top O' The Mornin'")).toEqual(['top', 'mornin'])
  })
})

describe('scoreCandidate', () => {
  it('scores 1 when every title token is present', () => {
    const tokens = tokenizeTitle('Cacio e Pepe')
    expect(scoreCandidate(tokens, 'Classic Cacio e Pepe pasta on a white plate')).toBe(1)
  })

  it('scores partial matches as a fraction', () => {
    const tokens = tokenizeTitle('Cacio e Pepe') // ['cacio', 'pepe'] — 'e' is length 1, filtered
    expect(scoreCandidate(tokens, 'a bowl of pepe soup')).toBe(0.5)
  })

  it('scores 0 for no overlap', () => {
    const tokens = tokenizeTitle('Cacio e Pepe')
    expect(scoreCandidate(tokens, 'a generic bowl of spaghetti')).toBe(0)
  })

  it('scores 0 rather than NaN when there are no significant tokens', () => {
    expect(scoreCandidate([], 'anything')).toBe(0)
  })

  it('is the exact quality-gate case from the brief: a generic pasta bowl should not score as Cacio e Pepe', () => {
    const tokens = tokenizeTitle('Cacio e Pepe')
    expect(scoreCandidate(tokens, 'a generic bowl of pasta')).toBe(0)
  })
})

describe('isAcceptableLicense', () => {
  it.each([
    'CC0',
    'cc0',
    'Public Domain',
    'PDM',
    'CC BY',
    'CC BY 4.0',
    'CC BY-SA',
    'CC BY-SA 3.0',
    'CC-BY-SA-4.0',
    'by', // Openverse's bare form
    'by-sa',
  ])('accepts %s', (license) => {
    expect(isAcceptableLicense(license)).toBe(true)
  })

  it.each([
    'CC BY-NC',
    'CC BY-NC-SA 4.0',
    'CC BY-ND',
    'CC BY-ND 2.0',
    'All Rights Reserved',
    'Copyrighted',
    'Getty Images Standard License',
    '',
    null,
    undefined,
  ])('rejects %s', (license) => {
    expect(isAcceptableLicense(license)).toBe(false)
  })
})

describe('extractImageFromHtml', () => {
  it('extracts og:image and og:title', () => {
    const html = `
      <html><head>
        <meta property="og:title" content="Cacio e Pepe — Site Name">
        <meta property="og:image" content="https://example.com/cacio-e-pepe.jpg">
      </head><body></body></html>`
    const result = extractImageFromHtml(html)
    expect(result.ogImage).toBe('https://example.com/cacio-e-pepe.jpg')
    expect(result.pageTitle).toBe('Cacio e Pepe — Site Name')
  })

  it('extracts og:image when attribute order is reversed', () => {
    const html = `<meta content="https://example.com/reversed.jpg" property="og:image">`
    expect(extractImageFromHtml(html).ogImage).toBe('https://example.com/reversed.jpg')
  })

  it('extracts twitter:image as a fallback source', () => {
    const html = `<meta name="twitter:image" content="https://example.com/tw.jpg">`
    expect(extractImageFromHtml(html).twitterImage).toBe('https://example.com/tw.jpg')
  })

  it('falls back to <title> when there is no og:title', () => {
    const html = `<html><head><title>Plain Title</title></head></html>`
    expect(extractImageFromHtml(html).pageTitle).toBe('Plain Title')
  })

  it('extracts a JSON-LD Recipe.image given as a plain string', () => {
    const html = `
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Recipe","name":"Test","image":"https://example.com/ld.jpg"}
      </script>`
    expect(extractImageFromHtml(html).jsonLdImage).toBe('https://example.com/ld.jpg')
  })

  it('extracts a JSON-LD Recipe.image given as an ImageObject', () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Recipe","image":{"@type":"ImageObject","url":"https://example.com/ld-obj.jpg"}}
      </script>`
    expect(extractImageFromHtml(html).jsonLdImage).toBe('https://example.com/ld-obj.jpg')
  })

  it('extracts a JSON-LD Recipe.image given as an array', () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Recipe","image":["https://example.com/first.jpg","https://example.com/second.jpg"]}
      </script>`
    expect(extractImageFromHtml(html).jsonLdImage).toBe('https://example.com/first.jpg')
  })

  it('finds a Recipe node inside an @graph array', () => {
    const html = `
      <script type="application/ld+json">
        {"@graph":[{"@type":"WebPage"},{"@type":"Recipe","image":"https://example.com/graph.jpg"}]}
      </script>`
    expect(extractImageFromHtml(html).jsonLdImage).toBe('https://example.com/graph.jpg')
  })

  it('does not throw on malformed JSON-LD, and finds nothing from it', () => {
    const html = `<script type="application/ld+json">{ not valid json </script>`
    expect(() => extractImageFromHtml(html)).not.toThrow()
    expect(extractImageFromHtml(html).jsonLdImage).toBeUndefined()
  })

  it('returns an empty result for a page with none of these', () => {
    const result = extractImageFromHtml('<html><body>nothing here</body></html>')
    expect(result.ogImage).toBeUndefined()
    expect(result.twitterImage).toBeUndefined()
    expect(result.jsonLdImage).toBeUndefined()
  })
})

describe('looksLikeNonPhoto', () => {
  it('rejects svg by extension', () => {
    expect(looksLikeNonPhoto('https://example.com/thing.svg')).toBe(true)
  })

  it('rejects svg by mime type even with a misleading extension', () => {
    expect(looksLikeNonPhoto('https://example.com/thing.jpg', 'image/svg+xml')).toBe(true)
  })

  it('rejects a non-image mime type', () => {
    expect(looksLikeNonPhoto('https://example.com/thing.jpg', 'application/pdf')).toBe(true)
  })

  it('rejects filenames that read as logos/diagrams', () => {
    expect(looksLikeNonPhoto('https://example.com/site-logo.png')).toBe(true)
    expect(looksLikeNonPhoto('https://example.com/nutrition-chart.png')).toBe(true)
    expect(looksLikeNonPhoto('https://example.com/favicon.png')).toBe(true)
  })

  it('accepts an ordinary photo url', () => {
    expect(looksLikeNonPhoto('https://example.com/cacio-e-pepe.jpg', 'image/jpeg')).toBe(false)
  })
})

describe('buildDishCoreQuery', () => {
  it('strips equipment and marketing prefixes to isolate the core dish name', () => {
    expect(buildDishCoreQuery('Blackstone Chicken Shawarma Plate')).toBe('Chicken Shawarma Plate')
    expect(buildDishCoreQuery('High Protein Big Boy Beef Bowls (Freezer Friendly)')).toBe('Beef Bowls')
  })

  it('returns null when nothing is stripped', () => {
    expect(buildDishCoreQuery('Cacio e Pepe')).toBeNull()
  })
})

describe('buildFallbackQuery', () => {
  it('strips cuisine words shared with the title', () => {
    expect(buildFallbackQuery('Cajun Chicken Pasta', 'Cajun/Creole')).toBe('Chicken Pasta')
  })

  it('returns null when there is no cuisine', () => {
    expect(buildFallbackQuery('Gazpacho', null)).toBeNull()
  })

  it('returns null when stripping changes nothing', () => {
    expect(buildFallbackQuery('Turkey Hash', 'American')).toBeNull()
  })
})

describe('withTimeout', () => {
  it('resolves with the promise value when it finishes in time', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 200, 'fast')).resolves.toBe('ok')
  })

  it('rejects with a descriptive timeout error when the deadline expires', async () => {
    const never = new Promise<string>(() => {})
    await expect(withTimeout(never, 20, 'slow-recipe')).rejects.toThrow('slow-recipe timed out after 20ms')
  })
})
