import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractJsonLdBlocks,
  extractMicrodataRecipe,
  extractOgImage,
  fetchRecipeHtml,
  findRecipeNode,
  isBlockedHost,
  parseIsoDuration,
  toDraft,
  type RecipeNode,
} from './scrape'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// isBlockedHost
// ---------------------------------------------------------------------------

describe('isBlockedHost', () => {
  it.each([
    'localhost',
    'sub.localhost',
    'foo.local',
    '0.0.0.0',
    '127.0.0.1',
    '127.1.2.3',
    '169.254.1.1',
    '10.0.0.5',
    '10.255.255.255',
    '192.168.1.1',
    '172.16.0.1',
    '172.31.255.255',
    '::1',
    '[::1]',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
  ])('blocks %s', (host) => {
    expect(isBlockedHost(host)).toBe(true)
  })

  it.each(['example.com', 'www.allrecipes.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.1.1', '1.10.0.5'])(
    'allows %s',
    (host) => {
      expect(isBlockedHost(host)).toBe(false)
    },
  )
})

// ---------------------------------------------------------------------------
// fetchRecipeHtml
// ---------------------------------------------------------------------------

describe('fetchRecipeHtml', () => {
  it('rejects a non-http(s) scheme before ever calling fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('ftp://example.com/recipe')).rejects.toMatchObject({
      name: 'ImportFetchError',
      reason: 'invalid_url',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an unparseable URL before ever calling fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('not a url')).rejects.toMatchObject({ reason: 'invalid_url' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a blocked host before ever calling fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('http://127.0.0.1:8787/recipe')).rejects.toMatchObject({
      name: 'ImportFetchError',
      reason: 'blocked_host',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns the body text on a plain 200 response', async () => {
    const html = '<html><body>a recipe</body></html>'
    const fetchMock = vi.fn(async () => new Response(html, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/recipe')).resolves.toBe(html)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('follows a redirect and re-validates the target host, resolving relative Location headers', async () => {
    const html = '<html>final</html>'
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: '/moved' } }))
      .mockResolvedValueOnce(new Response(html, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/recipe')).resolves.toBe(html)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('https://example.com/moved')
  })

  it('rejects a redirect pointing at a blocked host without following it (SSRF via redirect)', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/recipe')).rejects.toMatchObject({ reason: 'blocked_host' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives up after too many redirects', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://example.com/next' } }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/recipe')).rejects.toMatchObject({ reason: 'too_many_redirects' })
    // MAX_REDIRECTS (5) hops followed + the 1 initial request that starts the chain = 6 calls before giving up.
    expect(fetchMock.mock.calls.length).toBe(6)
  })

  it('rejects a non-2xx response with the status attached', async () => {
    const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/gone')).rejects.toMatchObject({ reason: 'http_error', status: 404 })
  })

  it('wraps a raw fetch rejection as a network_error', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('getaddrinfo ENOTFOUND')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://nowhere.invalid/recipe')).rejects.toMatchObject({ reason: 'network_error' })
  })

  it('rejects a response body larger than the size cap without hanging', async () => {
    // Mirrors scrape.ts's MAX_RESPONSE_BYTES (~2 MB) — kept as a literal here
    // rather than importing the constant, so this test fails loudly if the
    // module's cap and this expectation ever drift apart.
    const oversized = 'a'.repeat(2 * 1024 * 1024 + 1024)
    const fetchMock = vi.fn(async () => new Response(oversized, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRecipeHtml('https://example.com/huge')).rejects.toMatchObject({ reason: 'too_large' })
  })

  it('aborts and rejects with reason "timeout" past the 8s bound, never hanging indefinitely', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted', 'AbortError'))
        })
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const promise = fetchRecipeHtml('https://example.com/slow')
    const assertion = expect(promise).rejects.toMatchObject({ reason: 'timeout' })
    await vi.advanceTimersByTimeAsync(8000)
    await assertion
  })
})

// ---------------------------------------------------------------------------
// extractJsonLdBlocks — HTMLRewriter shim (no Workers runtime under vitest)
// ---------------------------------------------------------------------------

describe('extractJsonLdBlocks', () => {
  it('returns an empty array when HTMLRewriter is unavailable (vitest/jsdom has no Workers runtime)', async () => {
    expect(typeof HTMLRewriter).toBe('undefined')
    await expect(extractJsonLdBlocks('<script type="application/ld+json">{}</script>')).resolves.toEqual([])
  })
})

// ---------------------------------------------------------------------------
// findRecipeNode
// ---------------------------------------------------------------------------

describe('findRecipeNode', () => {
  it('finds a bare Recipe object', () => {
    const recipe = { '@type': 'Recipe', name: 'Tacos' }
    expect(findRecipeNode([recipe])).toBe(recipe)
  })

  it('finds a Recipe inside a top-level array with other nodes', () => {
    const recipe = { '@type': 'Recipe', name: 'Tacos' }
    const website = { '@type': 'WebSite', name: 'Some Blog' }
    expect(findRecipeNode([[website, recipe]])).toBe(recipe)
  })

  it('finds a Recipe nested inside @graph', () => {
    const recipe = { '@type': 'Recipe', name: 'Tacos' }
    const block = { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, recipe] }
    expect(findRecipeNode([block])).toBe(recipe)
  })

  it('matches when @type is an array of types', () => {
    const recipe = { '@type': ['Recipe', 'NewsArticle'], name: 'Tacos' }
    expect(findRecipeNode([recipe])).toBe(recipe)
  })

  it('finds a Recipe nested under mainEntity', () => {
    const recipe = { '@type': 'Recipe', name: 'Tacos' }
    const page = { '@type': 'WebPage', mainEntity: recipe }
    expect(findRecipeNode([page])).toBe(recipe)
  })

  it('finds a Recipe nested under mainEntityOfPage', () => {
    const recipe = { '@type': 'Recipe', name: 'Tacos' }
    const wrapper = { '@type': 'Thing', mainEntityOfPage: recipe }
    expect(findRecipeNode([wrapper])).toBe(recipe)
  })

  it('returns null when no block contains a Recipe', () => {
    const blocks = [{ '@type': 'WebSite' }, { '@type': 'BreadcrumbList', itemListElement: [] }]
    expect(findRecipeNode(blocks)).toBeNull()
  })

  it('returns null for an empty blocks array', () => {
    expect(findRecipeNode([])).toBeNull()
  })

  it('does not infinite-loop on a self-referencing @graph', () => {
    const block: Record<string, unknown> = { '@type': 'WebPage' }
    block['@graph'] = [block]
    expect(findRecipeNode([block])).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// toDraft
// ---------------------------------------------------------------------------

function recipe(overrides: Partial<RecipeNode>): RecipeNode {
  return { '@type': 'Recipe', ...overrides }
}

describe('toDraft — title', () => {
  it('takes a plain string name', () => {
    expect(toDraft(recipe({ name: 'Tacos' })).title).toBe('Tacos')
  })

  it('takes the first usable entry when name is an array', () => {
    expect(toDraft(recipe({ name: ['', 'Tacos', 'Tacos (alt)'] })).title).toBe('Tacos')
  })

  it('unwraps an @value-bearing object', () => {
    expect(toDraft(recipe({ name: { '@value': 'Tacos' } })).title).toBe('Tacos')
  })

  it('is null when name is absent', () => {
    expect(toDraft(recipe({})).title).toBeNull()
  })
})

describe('toDraft — servings (recipeYield)', () => {
  it('parses "4 servings"', () => {
    expect(toDraft(recipe({ recipeYield: '4 servings' })).servings).toBe(4)
  })

  it('parses a plain number', () => {
    expect(toDraft(recipe({ recipeYield: 4 })).servings).toBe(4)
  })

  it('takes the first numeric candidate from an array', () => {
    expect(toDraft(recipe({ recipeYield: ['4', '4 servings'] })).servings).toBe(4)
  })

  it('takes the first number in a range like "Serves 4-6"', () => {
    expect(toDraft(recipe({ recipeYield: 'Serves 4-6' })).servings).toBe(4)
  })

  it('is null when absent', () => {
    expect(toDraft(recipe({})).servings).toBeNull()
  })
})

describe('toDraft — ingredient lines', () => {
  it('reads recipeIngredient as an array, raw and untouched', () => {
    const draft = toDraft(recipe({ recipeIngredient: ['2 cups flour', '1 tsp salt'] }))
    expect(draft.ingredientLines).toEqual(['2 cups flour', '1 tsp salt'])
  })

  it('reads recipeIngredient as a single string', () => {
    expect(toDraft(recipe({ recipeIngredient: '2 cups flour' })).ingredientLines).toEqual(['2 cups flour'])
  })

  it('falls back to the older "ingredients" key when recipeIngredient is absent', () => {
    expect(toDraft(recipe({ ingredients: ['1 lb pork'] })).ingredientLines).toEqual(['1 lb pork'])
  })

  it('prefers recipeIngredient over ingredients when both are present', () => {
    const draft = toDraft(recipe({ recipeIngredient: ['a'], ingredients: ['b'] }))
    expect(draft.ingredientLines).toEqual(['a'])
  })

  it('is an empty array when absent', () => {
    expect(toDraft(recipe({})).ingredientLines).toEqual([])
  })
})

describe('toDraft — step texts (recipeInstructions)', () => {
  it('splits a plain string on newlines', () => {
    const draft = toDraft(recipe({ recipeInstructions: 'Preheat oven.\nMix ingredients.\nBake for 20 minutes.' }))
    expect(draft.stepTexts).toEqual(['Preheat oven.', 'Mix ingredients.', 'Bake for 20 minutes.'])
  })

  it('splits a plain string on inline numbered markers', () => {
    const draft = toDraft(recipe({ recipeInstructions: '1. Preheat oven. 2. Mix ingredients. 3. Bake for 20 minutes.' }))
    expect(draft.stepTexts).toEqual(['Preheat oven.', 'Mix ingredients.', 'Bake for 20 minutes.'])
  })

  it('takes an array of plain strings as-is', () => {
    const draft = toDraft(recipe({ recipeInstructions: ['Preheat oven.', 'Mix ingredients.', 'Bake.'] }))
    expect(draft.stepTexts).toEqual(['Preheat oven.', 'Mix ingredients.', 'Bake.'])
  })

  it('reads an array of HowToStep objects', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Preheat oven.' },
          { '@type': 'HowToStep', text: 'Mix ingredients.' },
        ],
      }),
    )
    expect(draft.stepTexts).toEqual(['Preheat oven.', 'Mix ingredients.'])
  })

  it('flattens HowToSection nodes, keeping order and emitting section headers for parseSteps (§3.1.2)', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            name: 'Sauce',
            itemListElement: [
              { '@type': 'HowToStep', text: 'Simmer tomatoes.' },
              { '@type': 'HowToStep', text: 'Blend until smooth.' },
            ],
          },
          {
            '@type': 'HowToSection',
            name: 'Assembly',
            itemListElement: [{ '@type': 'HowToStep', text: 'Plate and serve.' }],
          },
        ],
      }),
    )
    expect(draft.stepTexts).toEqual(['## Sauce', 'Simmer tomatoes.', 'Blend until smooth.', '## Assembly', 'Plate and serve.'])
  })

  it('omits a section header when HowToSection has no name', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            itemListElement: [{ '@type': 'HowToStep', text: 'Simmer tomatoes.' }],
          },
        ],
      }),
    )
    expect(draft.stepTexts).toEqual(['Simmer tomatoes.'])
  })

  it('is an empty array when absent', () => {
    expect(toDraft(recipe({})).stepTexts).toEqual([])
  })
})

describe('toDraft — step text cleanup (tags, entities, whitespace)', () => {
  it('strips tags and decodes the common entities', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: ['Preheat the oven to 350&deg;F &amp; grease the <b>pan</b> &lt;carefully&gt; &quot;don&#39;t&quot; skip &nbsp; this.'],
      }),
    )
    // &deg; is intentionally NOT in the "common entities" list (amp/lt/gt/quot/#39/nbsp)
    // so it's left as-is rather than guessed at.
    expect(draft.stepTexts).toEqual([`Preheat the oven to 350&deg;F & grease the pan <carefully> "don't" skip this.`])
  })

  it('collapses internal whitespace left behind by stripped tags', () => {
    const draft = toDraft(recipe({ recipeInstructions: ['Mix   well,   <em>then</em>   rest.'] }))
    expect(draft.stepTexts).toEqual(['Mix well, then rest.'])
  })
})

describe('toDraft — image URL', () => {
  it('takes a plain string', () => {
    expect(toDraft(recipe({ image: 'https://example.com/a.jpg' })).imageUrl).toBe('https://example.com/a.jpg')
  })

  it('takes the first entry from an array', () => {
    expect(toDraft(recipe({ image: ['https://example.com/a.jpg', 'https://example.com/b.jpg'] })).imageUrl).toBe(
      'https://example.com/a.jpg',
    )
  })

  it('reads an ImageObject', () => {
    expect(toDraft(recipe({ image: { '@type': 'ImageObject', url: 'https://example.com/a.jpg' } })).imageUrl).toBe(
      'https://example.com/a.jpg',
    )
  })

  it('is null when absent', () => {
    expect(toDraft(recipe({})).imageUrl).toBeNull()
  })
})

/**
 * `cookTimeMinutes` has to mean the same thing an existing row's bucket
 * midpoint means — total time to the table (§4.5) — or the library's
 * cook-time filter silently compares two different quantities. See
 * `resolveTotalMinutes`.
 */
describe('toDraft — times', () => {
  it('trusts totalTime over the sum, when the site states one', () => {
    // 30 + 15 = 45, but the site says an hour. The gap is usually resting
    // or marinating time that appears in neither field; the site's own
    // total is the more honest answer.
    const draft = toDraft(recipe({ cookTime: 'PT30M', prepTime: 'PT15M', totalTime: 'PT1H' }))
    expect(draft.cookTimeMinutes).toBe(60)
    expect(draft.prepTimeMinutes).toBe(15)
  })

  it('sums cookTime + prepTime when there is no totalTime', () => {
    const draft = toDraft(recipe({ cookTime: 'PT30M', prepTime: 'PT15M' }))
    expect(draft.cookTimeMinutes).toBe(45)
    expect(draft.prepTimeMinutes).toBe(15)
  })

  /**
   * The regression this block exists for: an earlier revision required BOTH
   * cookTime and prepTime before summing and otherwise fell through to
   * totalTime, so a page publishing only `cookTime` produced null — throwing
   * away the single real number it had.
   */
  it('uses a lone cookTime rather than discarding it', () => {
    const draft = toDraft(recipe({ cookTime: 'PT45M' }))
    expect(draft.cookTimeMinutes).toBe(45)
    expect(draft.prepTimeMinutes).toBeNull()
  })

  it('uses a lone prepTime rather than discarding it', () => {
    const draft = toDraft(recipe({ prepTime: 'PT20M' }))
    expect(draft.cookTimeMinutes).toBe(20)
  })

  it('uses totalTime when neither cookTime nor prepTime is present', () => {
    expect(toDraft(recipe({ totalTime: 'PT1H' })).cookTimeMinutes).toBe(60)
  })

  it('is null when nothing is present', () => {
    const draft = toDraft(recipe({}))
    expect(draft.cookTimeMinutes).toBeNull()
    expect(draft.prepTimeMinutes).toBeNull()
  })
})

describe('toDraft — sourceUrl and notes', () => {
  it('takes the url field', () => {
    expect(toDraft(recipe({ url: 'https://example.com/recipe' })).sourceUrl).toBe('https://example.com/recipe')
  })

  it('falls back to mainEntityOfPage @id when url is absent', () => {
    const draft = toDraft(recipe({ mainEntityOfPage: { '@id': 'https://example.com/recipe' } }))
    expect(draft.sourceUrl).toBe('https://example.com/recipe')
  })

  it('is null when neither is present', () => {
    expect(toDraft(recipe({})).sourceUrl).toBeNull()
  })

  it('cleans HTML out of description for notes', () => {
    expect(toDraft(recipe({ description: 'A <b>great</b> weeknight taco.' })).notes).toBe('A great weeknight taco.')
  })

  it('is null when description is absent', () => {
    expect(toDraft(recipe({})).notes).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// parseIsoDuration
// ---------------------------------------------------------------------------

describe('parseIsoDuration', () => {
  it.each([
    ['PT30M', 30],
    ['PT1H', 60],
    ['PT1H30M', 90],
    ['PT2H15M', 135],
    ['P0DT0H45M', 45],
    ['PT90S', 2], // 90s = 1.5min, rounded to 2
  ])('%s -> %d minutes', (input, expected) => {
    expect(parseIsoDuration(input)).toBe(expected)
  })

  it('accepts a plain number as already-minutes', () => {
    expect(parseIsoDuration(25)).toBe(25)
  })

  it('accepts a numeric string as already-minutes', () => {
    expect(parseIsoDuration('25')).toBe(25)
  })

  it('returns null for garbage', () => {
    expect(parseIsoDuration('not a duration')).toBeNull()
  })

  it('returns null for "P" or "PT" alone', () => {
    expect(parseIsoDuration('P')).toBeNull()
    expect(parseIsoDuration('PT')).toBeNull()
  })

  it('returns null when absent', () => {
    expect(parseIsoDuration(undefined)).toBeNull()
    expect(parseIsoDuration(null)).toBeNull()
  })

  it('returns null for a non-string, non-number value', () => {
    expect(parseIsoDuration({ weird: true })).toBeNull()
  })
})

/**
 * Found in live testing against a real site, not in review: Budget Bytes
 * publishes "Quick &amp; Easy Garlic Noodles" as its JSON-LD `name`. An
 * undecoded entity here becomes the recipe's stored title and renders
 * literally throughout the library.
 */
describe('toDraft — title cleaning (live finding)', () => {
  it('decodes HTML entities in the title', () => {
    expect(toDraft(recipe({ name: 'Quick &amp; Easy Garlic Noodles' })).title).toBe('Quick & Easy Garlic Noodles')
  })

  it('decodes numeric entities in the title', () => {
    expect(toDraft(recipe({ name: 'Caf&#233; Style Eggs' })).title).toBe('Café Style Eggs')
  })

  it('strips stray tags from the title', () => {
    expect(toDraft(recipe({ name: '<em>Best</em> Chili' })).title).toBe('Best Chili')
  })

  it('collapses whitespace in the title', () => {
    expect(toDraft(recipe({ name: '  Garlic   Noodles \n' })).title).toBe('Garlic Noodles')
  })
})

describe('toDraft — HowToSection enhancements', () => {
  it('handles HowToSection with steps property instead of itemListElement', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            name: 'Marinade',
            steps: [{ '@type': 'HowToStep', text: 'Mix soy sauce and mirin.' }],
          },
        ],
      }),
    )
    expect(draft.stepTexts).toEqual(['## Marinade', 'Mix soy sauce and mirin.'])
  })

  it('strips trailing colon and truncates section names > 40 characters', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            name: 'Preparation and Mixing the Special Herb Sauce:',
            itemListElement: [{ '@type': 'HowToStep', text: 'Whisk vigorously.' }],
          },
        ],
      }),
    )
    expect(draft.stepTexts[0]).toBe('## Preparation and Mixing the Special Herb')
    expect(draft.stepTexts[0].length).toBeLessThanOrEqual(43) // '## ' + 40 chars max
    expect(draft.stepTexts[1]).toBe('Whisk vigorously.')
  })
})

describe('extractMicrodataRecipe', () => {
  it('extracts a complete recipe from HTML5 Microdata', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <div itemscope itemtype="http://schema.org/Recipe">
            <h1 itemprop="name">Cast Iron Ribeye</h1>
            <meta itemprop="recipeYield" content="2 servings">
            <meta itemprop="prepTime" content="PT10M">
            <meta itemprop="cookTime" content="PT15M">
            <img itemprop="image" src="https://example.com/steak.jpg" />
            <p itemprop="description">A tender ribeye with garlic herb butter.</p>
            <ul>
              <li itemprop="recipeIngredient">1 lb ribeye steak</li>
              <li itemprop="recipeIngredient">2 tbsp butter</li>
              <li itemprop="recipeIngredient">3 cloves garlic, crushed</li>
            </ul>
            <ol itemprop="recipeInstructions">
              <li>Season the steak liberally with salt.</li>
              <li>Sear in smoking hot skillet for 4 minutes per side.</li>
              <li>Baste with butter and crushed garlic.</li>
            </ol>
          </div>
        </body>
      </html>
    `
    const node = extractMicrodataRecipe(html)
    expect(node).not.toBeNull()
    const draft = toDraft(node!)
    expect(draft.title).toBe('Cast Iron Ribeye')
    expect(draft.servings).toBe(2)
    expect(draft.prepTimeMinutes).toBe(10)
    expect(draft.cookTimeMinutes).toBe(25) // prep 10 + cook 15
    expect(draft.imageUrl).toBe('https://example.com/steak.jpg')
    expect(draft.notes).toBe('A tender ribeye with garlic herb butter.')
    expect(draft.ingredientLines).toEqual([
      '1 lb ribeye steak',
      '2 tbsp butter',
      '3 cloves garlic, crushed',
    ])
    expect(draft.stepTexts).toEqual([
      'Season the steak liberally with salt.',
      'Sear in smoking hot skillet for 4 minutes per side.',
      'Baste with butter and crushed garlic.',
    ])
  })

  it('extracts HowToSection sections from Microdata markup', () => {
    const html = `
      <div itemscope itemtype="https://schema.org/Recipe">
        <h1 itemprop="name">Pizza Margherita</h1>
        <div itemprop="ingredients">2 cups flour</div>
        <div itemprop="ingredients">1 cup tomato sauce</div>
        <div itemprop="recipeInstructions">
          <div itemscope itemtype="http://schema.org/HowToSection">
            <h3 itemprop="name">Dough</h3>
            <div itemprop="itemListElement" itemscope itemtype="http://schema.org/HowToStep">
              <span itemprop="text">Knead dough for 10 minutes.</span>
            </div>
          </div>
          <div itemscope itemtype="http://schema.org/HowToSection">
            <h3 itemprop="name">Topping & Bake</h3>
            <div itemprop="itemListElement" itemscope itemtype="http://schema.org/HowToStep">
              <span itemprop="text">Spread tomato sauce and bake at 500F for 8 minutes.</span>
            </div>
          </div>
        </div>
      </div>
    `
    const node = extractMicrodataRecipe(html)
    expect(node).not.toBeNull()
    const draft = toDraft(node!)
    expect(draft.title).toBe('Pizza Margherita')
    expect(draft.ingredientLines).toEqual(['2 cups flour', '1 cup tomato sauce'])
    expect(draft.stepTexts).toEqual([
      '## Dough',
      'Knead dough for 10 minutes.',
      '## Topping & Bake',
      'Spread tomato sauce and bake at 500F for 8 minutes.',
    ])
  })

  it('returns null when no recipe microdata is present', () => {
    const html = '<html><body><h1>Not a recipe</h1><p>Just a blog post.</p></body></html>'
    expect(extractMicrodataRecipe(html)).toBeNull()
  })

  it('extracts section headers from <h3> / <strong> when HowToSection is absent', () => {
    const html = `
      <div itemscope itemtype="http://schema.org/Recipe">
        <h1 itemprop="name">Spaghetti</h1>
        <div itemprop="recipeInstructions">
          <h3>For the Sauce:</h3>
          <p>Crush tomatoes and simmer with garlic.</p>
          <strong>Pasta:</strong>
          <p>Boil spaghetti until al dente.</p>
        </div>
      </div>
    `
    const node = extractMicrodataRecipe(html)
    expect(node).not.toBeNull()
    const draft = toDraft(node!)
    expect(draft.stepTexts).toEqual([
      '## For the Sauce',
      'Crush tomatoes and simmer with garlic.',
      '## Pasta',
      'Boil spaghetti until al dente.',
    ])
  })

  it('falls back to og:image when microdata image is absent', () => {
    const html = `
      <meta property="og:image" content="https://example.com/og-hero.jpg" />
      <div itemscope itemtype="http://schema.org/Recipe">
        <h1 itemprop="name">Soup</h1>
        <ul>
          <li itemprop="recipeIngredient">1 onion</li>
        </ul>
      </div>
    `
    const node = extractMicrodataRecipe(html)
    expect(node).not.toBeNull()
    expect(node!.image).toBe('https://example.com/og-hero.jpg')
  })
})

describe('extractOgImage', () => {
  it('extracts og:image when property precedes content', () => {
    const html = '<meta property="og:image" content="https://example.com/cover.jpg" />'
    expect(extractOgImage(html)).toBe('https://example.com/cover.jpg')
  })

  it('extracts og:image when content precedes property', () => {
    const html = '<meta content="https://example.com/cover2.jpg" property="og:image" />'
    expect(extractOgImage(html)).toBe('https://example.com/cover2.jpg')
  })

  it('extracts og:image:secure_url or name="og:image"', () => {
    const html = '<meta name="og:image:secure_url" content="https://example.com/secure.jpg" />'
    expect(extractOgImage(html)).toBe('https://example.com/secure.jpg')
  })

  it('returns null when no og:image tag is present', () => {
    const html = '<meta name="description" content="A great recipe" />'
    expect(extractOgImage(html)).toBeNull()
  })
})

describe('toDraft — og:image fallback', () => {
  it('falls back to og:image from html when node.image is absent', () => {
    const html = '<html><head><meta property="og:image" content="https://example.com/og.jpg"></head></html>'
    const draft = toDraft(recipe({ name: 'Tacos' }), html)
    expect(draft.imageUrl).toBe('https://example.com/og.jpg')
  })

  it('prefers node.image over og:image when both are present', () => {
    const html = '<html><head><meta property="og:image" content="https://example.com/og.jpg"></head></html>'
    const draft = toDraft(recipe({ name: 'Tacos', image: 'https://example.com/node.jpg' }), html)
    expect(draft.imageUrl).toBe('https://example.com/node.jpg')
  })
})

describe('toDraft — plain instruction HTML headers', () => {
  it('converts <h3>, <h4>, and <strong> section headers into markdown ## headers', () => {
    const draft = toDraft(
      recipe({
        recipeInstructions:
          '<h3>Sauce</h3><p>Simmer the tomatoes.</p><h4>Assembly</h4><p>Toss with pasta.</p><strong>For the Garnish:</strong><p>Sprinkle basil.</p>',
      }),
    )
    expect(draft.stepTexts).toEqual([
      '## Sauce',
      'Simmer the tomatoes.',
      '## Assembly',
      'Toss with pasta.',
      '## Garnish:',
      'Sprinkle basil.',
    ])
  })
})
