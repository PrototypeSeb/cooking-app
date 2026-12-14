import { describe, expect, it } from 'vitest'
import { buildPreview, previewOcr, previewSocialText } from './import'
import type { MasterIngredient } from '../import/match'
import type { ScrapedDraft } from '../import/scrape'

const master: MasterIngredient[] = [
  { id: 1, name: 'White Onion', aliases: [] },
  { id: 2, name: 'Chicken Breast', aliases: [] },
  { id: 3, name: 'Green Onion', aliases: ['scallion'] },
]

const allergensById = new Map<number, string[]>([
  [1, []],
  [2, []],
  [3, []],
])

const draft = (over: Partial<ScrapedDraft> = {}): ScrapedDraft => ({
  title: 'Test Recipe',
  sourceUrl: 'https://example.com/r',
  servings: 4,
  cookTimeMinutes: 45,
  prepTimeMinutes: 15,
  ingredientLines: [],
  stepTexts: [],
  imageUrl: null,
  notes: null,
  ...over,
})

describe('buildPreview — D6 is the reason this route exists in this shape', () => {
  /**
   * The web importer is the first path in this project's history that can
   * introduce a peanut ingredient — the library has been peanut-free by
   * accident, not construction (Phase 3, measurement 4). The seeded
   * never_recommend rule only fires against contains_allergens, so the
   * prefill below is the entire mechanism.
   */
  it('suggests the peanuts tag for a new peanut ingredient', () => {
    const preview = buildPreview(draft({ ingredientLines: ['1/2 cup peanut butter'] }), master, allergensById)
    expect(preview.lines[0].ingredientId).toBeNull()
    expect(preview.lines[0].suggestedAllergens).toContain('peanuts')
  })

  it('warns loudly, in plain language, without blocking the save', () => {
    const preview = buildPreview(draft({ ingredientLines: ['1/2 cup peanut butter'] }), master, allergensById)
    const warning = preview.warnings.find((w) => w.toLowerCase().includes('peanut'))
    expect(warning).toBeDefined()
    // The library may hold a peanut recipe; D6 governs recommendation.
    expect(warning).toMatch(/never recommend/i)
  })

  it('surfaces peanuts carried by an already-existing master ingredient', () => {
    const withPeanut: MasterIngredient[] = [{ id: 9, name: 'Peanut Oil', aliases: [] }]
    const allergens = new Map<number, string[]>([[9, ['peanuts']]])
    const preview = buildPreview(draft({ ingredientLines: ['2 tbsp peanut oil'] }), withPeanut, allergens)
    expect(preview.lines[0].existingAllergens).toContain('peanuts')
    expect(preview.warnings.some((w) => w.toLowerCase().includes('peanut'))).toBe(true)
  })

  it('says nothing about peanuts for an ordinary recipe', () => {
    const preview = buildPreview(draft({ ingredientLines: ['2 cups white onion'] }), master, allergensById)
    expect(preview.warnings.some((w) => w.toLowerCase().includes('peanut'))).toBe(false)
  })

  /**
   * Re-deriving allergens for an existing master row would quietly
   * second-guess a value a human curated. Phase 3's 0005/0006 lesson: the
   * data can identify an ingredient's composition, but the household owns
   * what happens about it.
   */
  it('never re-derives allergens for an ingredient that already exists', () => {
    const preview = buildPreview(draft({ ingredientLines: ['2 cups white onion'] }), master, allergensById)
    expect(preview.lines[0].ingredientId).toBe(1)
    expect(preview.lines[0].suggestedAllergens).toEqual([])
  })
})

describe('buildPreview — what the confirmation screen needs', () => {
  it('counts exactly the lines needing a decision', () => {
    const preview = buildPreview(
      draft({ ingredientLines: ['2 cups white onion', '1 tbsp gochujang', '3 scallions'] }),
      master,
      allergensById,
    )
    expect(preview.unresolvedCount).toBe(1)
    expect(preview.warnings.some((w) => w.includes('1 ingredient needs'))).toBe(true)
  })

  it('keeps every line, including ones it could not match', () => {
    const lines = ['2 cups white onion', '1 tbsp gochujang', 'a pinch of something']
    const preview = buildPreview(draft({ ingredientLines: lines }), master, allergensById)
    expect(preview.lines).toHaveLength(3)
  })

  it('always marks a scraped cook time as imported, never bucket', () => {
    expect(buildPreview(draft(), master, allergensById).cookTimeSource).toBe('imported')
  })

  // §6.12b / D-21: the four timeline fields must be populated at creation.
  it('populates timeline fields and flags the steps that state no duration', () => {
    const preview = buildPreview(
      draft({ stepTexts: ['Dice the onion.', 'Simmer for 20 minutes.'] }),
      master,
      allergensById,
    )
    expect(preview.steps).toHaveLength(2)
    expect(preview.steps[1].durationMinutes).toBe(20)
    expect(preview.steps[1].isPassive).toBe(true)
    expect(preview.steps[1].dependsOnSteps).toEqual([1])
    // Step 1 states no duration, so the recipe is flagged for §9.2 rather
    // than the gap being silently invisible.
    expect(preview.steps[0].durationMinutes).toBeNull()
    expect(preview.needsTimelineEnrichment).toBe(true)
  })

  it('does not flag enrichment when every step states a duration', () => {
    const preview = buildPreview(
      draft({ stepTexts: ['Sauté the onion for 5 minutes.', 'Simmer for 20 minutes.'] }),
      master,
      allergensById,
    )
    expect(preview.needsTimelineEnrichment).toBe(false)
  })

  it('says so plainly when a page yielded no steps', () => {
    const preview = buildPreview(draft({ stepTexts: [] }), master, allergensById)
    expect(preview.warnings.some((w) => w.includes('No steps found'))).toBe(true)
  })

  it('drops the "on that page" framing for the manual-paste origin — there is no page there', () => {
    const preview = buildPreview(draft({ stepTexts: [] }), master, allergensById, 'manual')
    expect(preview.warnings.some((w) => w.includes('on that page'))).toBe(false)
    expect(preview.warnings.some((w) => w.includes('No steps yet'))).toBe(true)
  })

  it('does not echo the raw line arrays back inside draft', () => {
    const preview = buildPreview(draft({ ingredientLines: ['2 cups white onion'] }), master, allergensById)
    expect(preview.draft).not.toHaveProperty('ingredientLines')
    expect(preview.draft).not.toHaveProperty('stepTexts')
    expect(preview.draft.title).toBe('Test Recipe')
  })

  it('applies ingredient_text_rules link and split rules during buildPreview', () => {
    const richMaster: MasterIngredient[] = [
      ...master,
      { id: 10, name: 'Salt', aliases: [] },
      { id: 11, name: 'Black Pepper', aliases: [] },
    ]
    const preview = buildPreview(
      draft({ ingredientLines: ['2 tbsp finely chopped scallions', 'salt and pepper to taste'] }),
      richMaster,
      allergensById,
      'web',
      [
        { normalizedText: 'finely chopped scallions', action: 'link', ingredientId: 3, ingredientIds: [] },
        { normalizedText: 'salt and pepper to taste', action: 'split', ingredientId: null, ingredientIds: [10, 11] },
      ],
    )
    expect(preview.lines).toHaveLength(3)
    expect(preview.lines[0]).toMatchObject({ ingredientId: 3, ingredientName: 'Green Onion', confidence: 'alias' })
    expect(preview.lines[1]).toMatchObject({ ingredientId: 10, ingredientName: 'Salt', confidence: 'alias' })
    expect(preview.lines[2]).toMatchObject({ ingredientId: 11, ingredientName: 'Black Pepper', confidence: 'alias' })
    expect(preview.unresolvedCount).toBe(0)
  })

  it('auto-links culinary synonyms in buildPreview and lets explicit ingredient_text_rules override', () => {
    const synMaster: MasterIngredient[] = [
      { id: 1, name: 'Green Onion', aliases: [] },
      { id: 2, name: 'Chickpeas', aliases: [] },
      { id: 3, name: 'Chives', aliases: [] },
    ]
    const preview = buildPreview(
      draft({ ingredientLines: ['2 cups garbanzo beans', '3 scallions', '1 tbsp spring onions'] }),
      synMaster,
      new Map(),
      'web',
      [{ normalizedText: 'spring onions', action: 'link', ingredientId: 3, ingredientIds: [] }],
    )
    expect(preview.lines[0]).toMatchObject({ ingredientId: 2, ingredientName: 'Chickpeas', confidence: 'synonym' })
    expect(preview.lines[1]).toMatchObject({ ingredientId: 1, ingredientName: 'Green Onion', confidence: 'synonym' })
    expect(preview.lines[2]).toMatchObject({ ingredientId: 3, ingredientName: 'Chives', confidence: 'alias' })
    expect(preview.unresolvedCount).toBe(0)
  })
})

function fakeDb(rows: Array<{ id: number; name: string; aliases: string | null; contains_allergens: string | null }> = []): D1Database {
  return {
    prepare: () => ({
      bind: () => ({ all: async () => ({ results: rows }) }),
      all: async () => ({ results: rows }),
    }),
  } as unknown as D1Database
}

function fakeAi(responseString: string): Ai {
  return {
    run: async () => ({ response: responseString }),
  } as unknown as Ai
}

describe('previewOcr endpoint', () => {
  const dummyDb = fakeDb([
    { id: 1, name: 'Chicken Breast', aliases: null, contains_allergens: null },
    { id: 2, name: 'Garlic', aliases: null, contains_allergens: null },
  ])

  it('rejects missing or empty image with 400', async () => {
    const res = await previewOcr(dummyDb, fakeAi(''), {})
    expect(res.status).toBe(400)
    const data = (await res.json()) as { reason: string }
    expect(data.reason).toBe('invalid_image')
  })

  it('rejects with 503 if Workers AI is not bound', async () => {
    const res = await previewOcr(dummyDb, undefined, { image: 'data:image/jpeg;base64,ZmFrZQ==' })
    expect(res.status).toBe(503)
    const data = (await res.json()) as { reason: string }
    expect(data.reason).toBe('ai_unavailable')
  })

  it('parses valid vision OCR output into an ImportPreview draft', async () => {
    const aiResponse = JSON.stringify({
      title: 'Cookbook Lemon Chicken',
      servings: 4,
      cookTimeMinutes: 20,
      prepTimeMinutes: 10,
      ingredientLines: ['1 lb chicken breast', '2 cloves garlic, minced'],
      stepTexts: ['## Prep', 'Mince the garlic.', '## Cook', 'Sear chicken breast in skillet for 10 minutes.'],
      notes: 'From Grandma’s recipe notebook.',
    })
    const ai = fakeAi(aiResponse)
    const res = await previewOcr(dummyDb, ai, { image: 'data:image/jpeg;base64,ZmFrZQ==' })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { draft: { title: string }; steps: Array<{ partLabel: string | null }>; lines: unknown[] }
    expect(data.draft.title).toBe('Cookbook Lemon Chicken')
    expect(data.lines).toHaveLength(2)
    expect(data.steps).toHaveLength(2)
    expect(data.steps[0].partLabel).toBe('Prep')
    expect(data.steps[1].partLabel).toBe('Cook')
  })

  it('handles markdown code block wrappers in AI vision output', async () => {
    const aiResponse = `Here is the extracted recipe:\n\`\`\`json\n{\n  "title": "Wrapped Recipe",\n  "ingredientLines": ["1 cup flour"],\n  "stepTexts": ["Bake it."]\n}\n\`\`\``
    const ai = fakeAi(aiResponse)
    const res = await previewOcr(dummyDb, ai, { image: 'ZmFrZQ==' })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { draft: { title: string } }
    expect(data.draft.title).toBe('Wrapped Recipe')
  })
})

describe('previewSocialText endpoint', () => {
  const dummyDb = fakeDb()

  it('rejects empty text with 400', async () => {
    const res = await previewSocialText(dummyDb, undefined, { text: '   ' })
    expect(res.status).toBe(400)
    const data = (await res.json()) as { reason: string }
    expect(data.reason).toBe('empty_text')
  })

  it('extracts recipe using Workers AI text model', async () => {
    const aiResponse = JSON.stringify({
      title: 'Viral Garlic Butter Pasta',
      servings: 2,
      cookTimeMinutes: 15,
      ingredientLines: ['8 oz pasta', '3 tbsp butter', '4 cloves garlic'],
      stepTexts: ['Boil pasta.', 'Melt butter with garlic in pan.', 'Toss pasta with sauce.'],
    })
    const ai = fakeAi(aiResponse)
    const res = await previewSocialText(dummyDb, ai, {
      text: 'Hey guys! Today we make this incredible pasta! #food #viral\n8 oz pasta, 3 tbsp butter...',
      sourceUrl: 'https://tiktok.com/@chef/video/123',
    })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { draft: { title: string; sourceUrl: string }; lines: unknown[]; steps: unknown[] }
    expect(data.draft.title).toBe('Viral Garlic Butter Pasta')
    expect(data.draft.sourceUrl).toBe('https://tiktok.com/@chef/video/123')
    expect(data.lines).toHaveLength(3)
    expect(data.steps).toHaveLength(3)
  })

  it('falls back to heuristic parsing when AI model fails or is unavailable', async () => {
    const rawCaption = `
      Crispy Sesame Beef
      Ingredients:
      - 1 lb flank steak
      - 2 tbsp soy sauce
      - 1 tbsp sesame oil
      Directions:
      1. Slice flank steak thinly.
      2. Sear in hot wok for 4 minutes.
    `
    const res = await previewSocialText(dummyDb, undefined, { text: rawCaption })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { draft: { title: string }; lines: unknown[]; steps: unknown[] }
    expect(data.draft.title).toBe('Crispy Sesame Beef')
    expect(data.lines.length).toBeGreaterThanOrEqual(2)
    expect(data.steps.length).toBeGreaterThanOrEqual(1)
  })
})
