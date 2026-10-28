import { describe, expect, it } from 'vitest'
import { classifyPassive, classifyStation, needsTimelineEnrichment, parsePartHeader, parseSteps } from './steps'

describe('parseSteps — duration_minutes', () => {
  it('reads a plain "for N minutes" duration', () => {
    const [step] = parseSteps(['Simmer for 20 minutes.'])
    expect(step.durationMinutes).toBe(20)
    expect(step.durationInferred).toBe(true)
  })

  it('converts a bare "N hour" duration to minutes', () => {
    const [step] = parseSteps(['Bake 1 hour.'])
    expect(step.durationMinutes).toBe(60)
  })

  it('combines "N hour(s) M minutes" into one total', () => {
    const [step] = parseSteps(['Cook 1 hour 30 minutes.'])
    expect(step.durationMinutes).toBe(90)
  })

  it('takes the upper bound of a minutes range', () => {
    const [step] = parseSteps(['Simmer for 5-7 minutes.'])
    expect(step.durationMinutes).toBe(7)
  })

  it('takes the upper bound of an "X to Y minutes" range', () => {
    const [step] = parseSteps(['Cook for 5 to 7 minutes.'])
    expect(step.durationMinutes).toBe(7)
  })

  it('takes the upper bound of an hours range, converted to minutes', () => {
    const [step] = parseSteps(['Roast for 1-2 hours.'])
    expect(step.durationMinutes).toBe(120)
  })

  it('reads "about N mins" as a plain minute count', () => {
    const [step] = parseSteps(['Cook, about 10 mins.'])
    expect(step.durationMinutes).toBe(10)
  })

  it('rounds seconds up to 1 minute, never down to 0', () => {
    const [step] = parseSteps(['Broil for 45 seconds.'])
    expect(step.durationMinutes).toBe(1)
  })

  it('rounds a very short stated seconds duration up to 1, not 0', () => {
    const [step] = parseSteps(['Toast the spices for 10 seconds.'])
    expect(step.durationMinutes).toBe(1)
  })

  it('reads "half an hour" as 30 minutes despite no digit', () => {
    const [step] = parseSteps(['Let the dough rest for half an hour.'])
    expect(step.durationMinutes).toBe(30)
  })

  it('reads a bare "an hour" as 60 minutes despite no digit', () => {
    const [step] = parseSteps(['Proof the dough for an hour.'])
    expect(step.durationMinutes).toBe(60)
  })

  it('never invents a duration when the text states none', () => {
    const [step] = parseSteps(['Add the garlic and lime juice.'])
    expect(step.durationMinutes).toBeNull()
    expect(step.durationInferred).toBe(false)
  })

  it('does not misread the hour count out of an "N hour M minutes" range-like phrase', () => {
    // Regression guard: the hyphen-range regex must not fire on "1 hour"
    // in "1 hour 30 minutes" and truncate the total to just the hours.
    const [step] = parseSteps(['Braise for 1 hour 30 minutes, until fork-tender.'])
    expect(step.durationMinutes).toBe(90)
  })
})

describe('classifyPassive', () => {
  it('is true for a canonical passive verb (simmer)', () => {
    expect(classifyPassive('Simmer the sauce for 20 minutes.')).toBe(true)
  })

  it('is false for a canonical active verb (chop)', () => {
    expect(classifyPassive('Chop the onions.')).toBe(false)
  })

  it.each([
    'Bake for 45 minutes.',
    'Let the dough rest for an hour.',
    'Chill in the refrigerator overnight.',
    'Marinate the chicken for 2 hours.',
    'Set aside to cool.',
    'Let stand for 5 minutes before serving.',
    'Slow cook on low for 6 hours.',
  ])('is true for passive phrasing: %s', (text) => {
    expect(classifyPassive(text)).toBe(true)
  })

  it.each([
    'Dice the tomatoes and mince the garlic.',
    'Whisk the eggs and season with salt.',
    'Sauté the onions until translucent.',
    'Fold the egg whites into the batter.',
    'Drain the pasta and toss with olive oil.',
  ])('is false for active phrasing: %s', (text) => {
    expect(classifyPassive(text)).toBe(false)
  })

  /**
   * A mixed step resolves to ACTIVE regardless of which verb leads. Word
   * order is arguably the better linguistic guess, but the two errors cost
   * different amounts: calling an active step passive tells the timeline
   * you're free to walk away from a pan that needs you. See classifyPassive.
   */
  it.each([
    'Stir occasionally while it simmers for 20 minutes.',
    'Simmer for 20 minutes, stirring occasionally.',
  ])('resolves a mixed active+passive step to active regardless of word order: %s', (text) => {
    expect(classifyPassive(text)).toBe(false)
  })

  it('defaults to active (false) when neither list matches — not a guess either way', () => {
    expect(classifyPassive('Add the lime juice and cilantro.')).toBe(false)
  })
})

describe('classifyStation', () => {
  it('maps oven language to oven', () => {
    expect(classifyStation('Preheat the oven to 400°F.')).toBe('oven')
    expect(classifyStation('Roast the vegetables until caramelized.')).toBe('oven')
  })

  it('maps grill language to grill', () => {
    expect(classifyStation('Grill the corn for 10 minutes, turning occasionally.')).toBe('grill')
  })

  it('maps blackstone/flat-top/griddle language to blackstone', () => {
    expect(classifyStation('Cook on the Blackstone over high heat.')).toBe('blackstone')
    expect(classifyStation('Griddle the pancakes until golden.')).toBe('blackstone')
    expect(classifyStation('Cook on the flat-top for 2 minutes per side.')).toBe('blackstone')
  })

  it('maps skillet/pot/simmer language to stove', () => {
    expect(classifyStation('Heat a skillet over medium heat.')).toBe('stove')
    expect(classifyStation('Bring the pot to a simmer.')).toBe('stove')
  })

  it('maps chop/dice/mix language to prep', () => {
    expect(classifyStation('Chop the onions and mince the garlic.')).toBe('prep')
    expect(classifyStation('Whisk together the dressing ingredients.')).toBe('prep')
  })

  it('returns null rather than guessing when two stations are both plausible', () => {
    // Genuinely spans two stations (stove, then oven) — the honest answer
    // is null, not a coin flip between them.
    expect(classifyStation('Sear the chicken in a skillet, then transfer to the oven and roast for 20 minutes.')).toBeNull()
  })

  it('returns null when no equipment/verb language is present', () => {
    // "add" and "stir" alone aren't in any station's keyword list, so this
    // step truly carries no station signal.
    expect(classifyStation('Add the vanilla extract.')).toBeNull()
  })
})

describe('parseSteps — dependsOnSteps and structure', () => {
  it('defaults every step to depending on exactly its predecessor, and step 1 on nothing', () => {
    const steps = parseSteps(['Chop the onions.', 'Sauté the onions.', 'Simmer for 20 minutes.'])
    expect(steps.map((s) => s.dependsOnSteps)).toEqual([[], [1], [2]])
  })

  it('carries stepNumber (1-based) and the original text through unchanged', () => {
    const steps = parseSteps(['First step text.', 'Second step text.'])
    expect(steps[0]).toMatchObject({ stepNumber: 1, text: 'First step text.' })
    expect(steps[1]).toMatchObject({ stepNumber: 2, text: 'Second step text.' })
  })

  it('handles an empty step list', () => {
    expect(parseSteps([])).toEqual([])
  })
})

describe('parseSteps — part headers and per-part dependsOnSteps (Expansion §2.2, §3.1.2)', () => {
  it('parses colon-terminated headers and markdown headings without saving them as steps', () => {
    const steps = parseSteps([
      'Sauce:',
      'Brown the beef in a heavy pot over medium-high heat, about 8 minutes.',
      'Add the tomatoes and simmer uncovered for 25 minutes.',
      '## Pasta & bake',
      'Boil the ziti 2 minutes short of the package time.',
      'Layer with sauce and mozzarella; bake at 375°F for 30 minutes.',
    ])
    expect(steps).toHaveLength(4)
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2, 3, 4])
    expect(steps.map((s) => s.partLabel)).toEqual(['Sauce', 'Sauce', 'Pasta & bake', 'Pasta & bake'])
    // First step of each part has [] dependencies (§2.2, D-40)
    expect(steps.map((s) => s.dependsOnSteps)).toEqual([[], [1], [], [3]])
  })

  it('keeps partLabel null for steps before the first header', () => {
    const steps = parseSteps([
      'Preheat the oven to 375°F.',
      'Sauce:',
      'Simmer tomatoes for 20 minutes.',
    ])
    expect(steps).toHaveLength(2)
    expect(steps[0].partLabel).toBeNull()
    expect(steps[0].dependsOnSteps).toEqual([])
    expect(steps[1].partLabel).toBe('Sauce')
    expect(steps[1].dependsOnSteps).toEqual([])
  })

  it('recognizes a header line embedded at the top of a multiline step textarea', () => {
    const steps = parseSteps([
      'Sauce:\nBrown the beef for 8 minutes.',
      'Add tomatoes and simmer for 20 minutes.',
    ])
    expect(steps).toHaveLength(2)
    expect(steps[0].text).toBe('Brown the beef for 8 minutes.')
    expect(steps[0].partLabel).toBe('Sauce')
    expect(steps[1].partLabel).toBe('Sauce')
  })

  it('rejects real recipe steps containing sentence punctuation or exceeding 40 chars', () => {
    expect(parsePartHeader('Brown the beef for 8 minutes.')).toBeNull()
    expect(parsePartHeader('Note: do not overmix.')).toBeNull()
    expect(parsePartHeader('This header label is deliberately much longer than forty characters:')).toBeNull()
    expect(parsePartHeader('Sauce:')).toBe('Sauce')
    expect(parsePartHeader('  ## Pasta & bake  ')).toBe('Pasta & bake')
    expect(parsePartHeader('### For the Glaze:')).toBe('For the Glaze')
    expect(parsePartHeader('**Sauce**')).toBe('Sauce')
    expect(parsePartHeader('**Pasta & Bake**:')).toBe('Pasta & Bake')
    expect(parsePartHeader('For the Sauce:')).toBe('Sauce')
    expect(parsePartHeader('For the Glaze -')).toBe('Glaze')
    expect(parsePartHeader('Assembly —')).toBe('Assembly')
  })

  it('parses bold headers and culinary prefixes in parseSteps', () => {
    const steps = parseSteps([
      '**Dough**:',
      'Mix flour and water.',
      'For the Filling -',
      'Brown the meat.',
    ])
    expect(steps).toHaveLength(2)
    expect(steps[0].partLabel).toBe('Dough')
    expect(steps[0].dependsOnSteps).toEqual([])
    expect(steps[1].partLabel).toBe('Filling')
    expect(steps[1].dependsOnSteps).toEqual([])
  })

  it('resets dependsOnSteps at HowToSection boundaries generated during web scrape', () => {
    const rawStepTexts = [
      '## Filling',
      'Brown ground beef for 8 minutes.',
      'Add taco seasoning and simmer for 5 minutes.',
      '## Assembly',
      'Warm the tortillas.',
      'Fill with beef and shredded cheese.',
    ]
    const steps = parseSteps(rawStepTexts)
    expect(steps).toHaveLength(4)
    expect(steps.map((s) => s.partLabel)).toEqual(['Filling', 'Filling', 'Assembly', 'Assembly'])
    // Step 1: Filling, dependsOn: []
    // Step 2: Filling, dependsOn: [1]
    // Step 3: Assembly (section boundary!), dependsOn: []
    // Step 4: Assembly, dependsOn: [3]
    expect(steps.map((s) => s.dependsOnSteps)).toEqual([[], [1], [], [3]])
  })
})

describe('needsTimelineEnrichment', () => {
  it('is true when any step is missing a duration', () => {
    const steps = parseSteps(['Chop the onions.', 'Simmer for 20 minutes.'])
    expect(needsTimelineEnrichment(steps)).toBe(true)
  })

  it('is false when every step has a stated duration', () => {
    const steps = parseSteps(['Simmer for 5 minutes.', 'Bake for 1 hour.'])
    expect(needsTimelineEnrichment(steps)).toBe(false)
  })

  it('is false for an empty step list (vacuously nothing is missing)', () => {
    expect(needsTimelineEnrichment([])).toBe(false)
  })
})
