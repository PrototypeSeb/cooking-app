import { describe, expect, it } from 'vitest'
import { detectTimerSpans, formatTimerChipLabel, parseDurationMinutes } from './durations'

describe('detectTimerSpans', () => {
  it('detects a single minute duration with its nearest cooking verb', () => {
    const spans = detectTimerSpans('Add the tomatoes and simmer uncovered for 25 minutes.')
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject({
      minSec: 1500,
      maxSec: 1500,
      verb: 'Simmer',
      perSide: false,
      durationText: '25 min',
    })
    expect(formatTimerChipLabel(spans[0])).toBe('Simmer 25 min')
  })

  it('detects a range and sets minSec to the lower bound and maxSec to the upper bound (§3.1.4)', () => {
    const spans = detectTimerSpans('Bake for 5 to 7 minutes, until golden.')
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject({
      minSec: 300,
      maxSec: 420,
      verb: 'Bake',
      perSide: false,
      durationText: '5–7 min',
    })
    expect(formatTimerChipLabel(spans[0])).toBe('Bake 5–7 min')
  })

  it('detects multiple spans within a single step with their respective verbs', () => {
    const spans = detectTimerSpans(
      'Knead in the bowl until smooth, about 5 minutes. Cover and let rest for 30 minutes.',
    )
    expect(spans).toHaveLength(2)
    expect(formatTimerChipLabel(spans[0])).toBe('Knead 5 min')
    expect(formatTimerChipLabel(spans[1])).toBe('Rest 30 min')
  })

  it('detects per-side and on-each-side durations and flags perSide: true', () => {
    const s1 = detectTimerSpans('3 minutes per side')
    expect(s1).toHaveLength(1)
    expect(s1[0]).toMatchObject({
      minSec: 180,
      maxSec: 180,
      verb: null,
      perSide: true,
      durationText: '3 min (per side)',
    })
    expect(formatTimerChipLabel(s1[0])).toBe('3 min (per side)')

    const s2 = detectTimerSpans('Fry for 2 to 3 minutes on each side, or until golden brown.')
    expect(s2).toHaveLength(1)
    expect(s2[0]).toMatchObject({
      minSec: 120,
      maxSec: 180,
      verb: 'Fry',
      perSide: true,
      durationText: '2–3 min (per side)',
    })
    expect(formatTimerChipLabel(s2[0])).toBe('Fry 2–3 min (per side)')
  })

  it('handles seconds, hours, hours + minutes, half an hour, and a full minute', () => {
    expect(detectTimerSpans('Stir-fry until fragrant, about 15 seconds.')[0]).toMatchObject({
      minSec: 15,
      maxSec: 15,
      verb: 'Stir-fry',
      durationText: '15 sec',
    })
    expect(detectTimerSpans('Braise for 1 hour 30 minutes.')[0]).toMatchObject({
      minSec: 5400,
      maxSec: 5400,
      verb: 'Braise',
      durationText: '1 hr 30 min',
    })
    expect(detectTimerSpans('Let rest for half an hour.')[0]).toMatchObject({
      minSec: 1800,
      maxSec: 1800,
      verb: 'Rest',
      durationText: '30 min',
    })
    expect(detectTimerSpans('Allow to rise for an hour.')[0]).toMatchObject({
      minSec: 3600,
      maxSec: 3600,
      verb: 'Rise',
      durationText: '1 hr',
    })
    expect(detectTimerSpans('Boil it for a full minute.')[0]).toMatchObject({
      minSec: 60,
      maxSec: 60,
      verb: 'Boil',
      durationText: '1 min',
    })
  })

  it('rejects false positives: temperatures, dimensions, counts, minute steak, package offsets, and back-references', () => {
    expect(detectTimerSpans('Preheat oven to 375°F (190°C).')).toEqual([])
    expect(detectTimerSpans('Cut 2 cucumbers into 2-inch pieces and 3-4 inch lengths.')).toEqual([])
    expect(detectTimerSpans('Whisk 3 eggs in a 40-ounce bowl.')).toEqual([])
    expect(detectTimerSpans('Sear the 1 minute steak in a hot pan.')).toEqual([])
    expect(detectTimerSpans('Boil the ziti 2 minutes short of the package time.')).toEqual([])
    expect(detectTimerSpans('Shake until popping slows to 3 seconds between pops.')).toEqual([])

    // Back-reference "After the 30 minutes" is skipped while the two real durations are kept
    const locrio = detectTimerSpans(
      'Reduce the heat to medium-low and let cook for 30 minutes. After the 30 minutes, carefully stir the rice and chicken and cover. Continue cooking for an additional 5 to 10 minutes.',
    )
    expect(locrio).toHaveLength(2)
    expect(locrio[0].minSec).toBe(1800)
    expect(locrio[1].minSec).toBe(300)
    expect(locrio[1].maxSec).toBe(600)
  })

  it('keeps parseDurationMinutes upper-bound rule intact for timeline metadata', () => {
    expect(parseDurationMinutes('Bake for 5 to 7 minutes.')).toBe(7)
    expect(parseDurationMinutes('Let cook for 25 more minutes.')).toBe(25)
  })
})

