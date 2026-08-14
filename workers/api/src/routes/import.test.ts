import { describe, expect, it } from 'vitest'
import { buildPreview } from './import'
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
})
