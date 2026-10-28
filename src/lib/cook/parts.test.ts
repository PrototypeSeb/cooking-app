import { describe, expect, it } from 'vitest'
import {
  buildCookParts,
  formatPartDurationSummary,
  formatWhileYouWaitVerb,
  getStockedComponentTitles,
} from './parts'
import { SINGLE_PART_ID } from './session'

describe('buildCookParts', () => {
  it('returns a single part with source="single" and id="p:_" when no components or partLabels exist', () => {
    const parts = buildCookParts({
      title: 'Garlic Noodles',
      steps: [
        { stepNumber: 1, text: 'Boil water.', durationMinutes: 5, isPassive: false, station: 'stovetop', partLabel: null },
        { stepNumber: 2, text: 'Toss noodles.', durationMinutes: 2, isPassive: false, station: 'stovetop', partLabel: null },
      ],
    })

    expect(parts).toHaveLength(1)
    expect(parts[0]).toEqual({
      id: SINGLE_PART_ID,
      label: 'Garlic Noodles',
      source: 'single',
      steps: [
        {
          stepNumber: 1,
          originalStepNumber: 1,
          text: 'Boil water.',
          durationMinutes: 5,
          isPassive: false,
          station: 'stovetop',
          partLabel: null,
        },
        {
          stepNumber: 2,
          originalStepNumber: 2,
          text: 'Toss noodles.',
          durationMinutes: 2,
          isPassive: false,
          station: 'stovetop',
          partLabel: null,
        },
      ],
    })
  })

  it('groups parent steps by partLabel in order of first appearance and re-indexes steps 1..N per part', () => {
    const parts = buildCookParts({
      title: 'Baked Ziti',
      steps: [
        { stepNumber: 1, text: 'Sauté garlic.', durationMinutes: 3, isPassive: false, station: 'stovetop', partLabel: 'Sauce' },
        { stepNumber: 2, text: 'Simmer for 25 minutes.', durationMinutes: 25, isPassive: true, station: 'stovetop', partLabel: 'Sauce' },
        { stepNumber: 3, text: 'Boil pasta for 10 minutes.', durationMinutes: 10, isPassive: true, station: 'stovetop', partLabel: 'Pasta & bake' },
        { stepNumber: 4, text: 'Bake for 20 minutes.', durationMinutes: 20, isPassive: true, station: 'oven', partLabel: 'Pasta & bake' },
      ],
    })

    expect(parts).toHaveLength(2)
    expect(parts[0].id).toBe('p:sauce')
    expect(parts[0].label).toBe('Sauce')
    expect(parts[0].source).toBe('header')
    expect(parts[0].steps.map((s) => ({ stepNumber: s.stepNumber, originalStepNumber: s.originalStepNumber }))).toEqual([
      { stepNumber: 1, originalStepNumber: 1 },
      { stepNumber: 2, originalStepNumber: 2 },
    ])

    expect(parts[1].id).toBe('p:pasta-bake')
    expect(parts[1].label).toBe('Pasta & bake')
    expect(parts[1].source).toBe('header')
    expect(parts[1].steps.map((s) => ({ stepNumber: s.stepNumber, originalStepNumber: s.originalStepNumber }))).toEqual([
      { stepNumber: 1, originalStepNumber: 3 },
      { stepNumber: 2, originalStepNumber: 4 },
    ])
  })

  it('puts required unstocked components first and skips stocked or optional components', () => {
    const parts = buildCookParts({
      title: 'Japanese Katsu',
      components: [
        {
          slug: 'tonkatsu-sauce',
          title: 'Tonkatsu Sauce',
          isRequired: true,
          inStock: false,
          heroImageKey: null,
          steps: [
            { stepNumber: 1, text: 'Whisk ketchup and Worcestershire.', durationMinutes: 2, isPassive: false, station: 'prep' },
          ],
        },
        {
          slug: 'pickled-ginger',
          title: 'Pickled Ginger',
          isRequired: true,
          inStock: true,
          heroImageKey: null,
          steps: [
            { stepNumber: 1, text: 'Slice ginger thinly.', durationMinutes: 5, isPassive: false, station: 'prep' },
          ],
        },
        {
          slug: 'optional-slaw',
          title: 'Optional Slaw',
          isRequired: false,
          inStock: false,
          heroImageKey: null,
          steps: [
            { stepNumber: 1, text: 'Shred cabbage.', durationMinutes: 5, isPassive: false, station: 'prep' },
          ],
        },
      ],
      steps: [
        { stepNumber: 1, text: 'Bread pork cutlets.', durationMinutes: 5, isPassive: false, station: 'prep', partLabel: null },
        { stepNumber: 2, text: 'Fry for 6 minutes.', durationMinutes: 6, isPassive: false, station: 'stovetop', partLabel: null },
      ],
    })

    expect(parts).toHaveLength(2)
    expect(parts[0]).toMatchObject({
      id: 'c:tonkatsu-sauce',
      label: 'Tonkatsu Sauce',
      source: 'component',
    })
    expect(parts[1]).toMatchObject({
      id: SINGLE_PART_ID,
      label: 'Steps',
      source: 'header',
    })
  })

  it('collapses to single-part mode when all required components are in stock and parent has no part headers', () => {
    const parts = buildCookParts({
      title: 'Lasagna',
      components: [
        {
          slug: 'ragu',
          title: 'Ragù',
          isRequired: true,
          inStock: true,
          heroImageKey: null,
          steps: [{ stepNumber: 1, text: 'Simmer ragù.', durationMinutes: 60, isPassive: true, station: 'stovetop' }],
        },
      ],
      steps: [
        { stepNumber: 1, text: 'Layer noodles and ragù.', durationMinutes: 10, isPassive: false, station: 'prep', partLabel: null },
      ],
    })

    expect(parts).toHaveLength(1)
    expect(parts[0].source).toBe('single')
    expect(parts[0].id).toBe(SINGLE_PART_ID)
    expect(parts[0].label).toBe('Lasagna')
  })
})

describe('getStockedComponentTitles', () => {
  it('returns titles of required components that are in stock', () => {
    expect(
      getStockedComponentTitles([
        { slug: 'ragu', title: 'Ragù', isRequired: true, inStock: true, heroImageKey: null },
        { slug: 'sauce', title: 'Sauce', isRequired: true, inStock: false, heroImageKey: null },
        { slug: 'garnish', title: 'Garnish', isRequired: false, inStock: true, heroImageKey: null },
      ]),
    ).toEqual(['Ragù'])
  })
})

describe('formatPartDurationSummary', () => {
  it('formats active and passive minutes together', () => {
    expect(
      formatPartDurationSummary({
        steps: [
          { stepNumber: 1, originalStepNumber: 1, text: 'Chop', durationMinutes: 10, isPassive: false, station: 'prep' },
          { stepNumber: 2, originalStepNumber: 2, text: 'Sauté', durationMinutes: 10, isPassive: false, station: 'stovetop' },
          { stepNumber: 3, originalStepNumber: 3, text: 'Simmer', durationMinutes: 25, isPassive: true, station: 'stovetop' },
        ],
      }),
    ).toBe('~20m active · 25m hands-off')
  })

  it('falls back to step count when no durations exist', () => {
    expect(
      formatPartDurationSummary({
        steps: [{ stepNumber: 1, originalStepNumber: 1, text: 'Season to taste.', durationMinutes: null, isPassive: false, station: null }],
      }),
    ).toBe('1 step')
  })
})

describe('formatWhileYouWaitVerb', () => {
  it('inflects timer labels and falls back to step text or "cooks"', () => {
    expect(formatWhileYouWaitVerb('Simmer')).toBe('simmers')
    expect(formatWhileYouWaitVerb('Bake')).toBe('bakes')
    expect(formatWhileYouWaitVerb('Marinate')).toBe('marinates')
    expect(formatWhileYouWaitVerb('Step 2', 'Let the dough rest for 20 minutes.')).toBe('rests')
    expect(formatWhileYouWaitVerb('Step 2', 'Wait 10 minutes.')).toBe('cooks')
  })
})

