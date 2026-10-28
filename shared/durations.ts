/**
 * Shared duration parsing and in-step timer span detection (Expansion §2.4.5, §3.1.4).
 *
 * Included by both `tsconfig.app.json` (offline-capable Cook Mode on the client)
 * and `workers/api/tsconfig.json` (`import/steps.ts` on the Worker) so the two
 * never drift.
 */

export interface TimerSpan {
  /** Character offset in the source step text where the matched span begins. */
  index: number
  /** Exact matched substring from the source text. */
  raw: string
  /** Lower bound in seconds — the alarm fires here (§3.1.4 range rule). */
  minSec: number
  /** Upper bound in seconds (equals `minSec` unless the text gave a range). */
  maxSec: number
  /** Cooking verb nearest the span (e.g. "Simmer", "Bake"), or `null` when none is stated. */
  verb: string | null
  /** True when followed by "per side" / "on each side" / "each side". */
  perSide: boolean
  /** Compact duration text for chip display, e.g. "25 min", "5–7 min", "3 min (per side)". */
  durationText: string
}

// Ordered from most to least specific. A range and an "N hour(s) M
// minute(s)" combination both contain a plain number-plus-unit substring
// that would otherwise satisfy the "plain minutes" rule below (e.g. the
// "2" in "1-2 hours", or the "30" in "1 hour 30 minutes") — checking the
// more specific shapes first is what stops those from being misread as a
// short, wrong duration instead of the real, longer one.
export const RANGE_RE =
  /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:(?:more|additional|extra)\s+)?(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\b/
export const HOUR_MIN_RE =
  /(\d+(?:\.\d+)?)\s*(?:(?:more|additional|extra)\s+)?(?:hours?|hrs?|hr)\b(?:\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:(?:more|additional|extra)\s+)?(?:minutes?|mins?|min)\b)?/
export const HALF_HOUR_RE = /\bhalf\s+(?:an|a)\s+hour\b/
export const BARE_HOUR_RE = /\ban?\s+hour\b/
export const PLAIN_MINUTES_RE = /(\d+(?:\.\d+)?)\s*(?:(?:more|additional|extra)\s+)?(?:minutes?|mins?|min)\b/
export const PLAIN_SECONDS_RE = /(\d+(?:\.\d+)?)\s*(?:(?:more|additional|extra)\s+)?(?:seconds?|secs?|sec)\b/

export function unitToMinutes(value: number, unit: string): number {
  const first = unit[0].toLowerCase()
  if (first === 'h') return Math.round(value * 60)
  if (first === 'm') return Math.round(value)
  // Seconds — round up, never down to 0. A stated "45 seconds" is real
  // time on the timeline, and a 0-minute step would collapse to nothing.
  return Math.max(1, Math.ceil(value / 60))
}

function unitToSeconds(value: number, unit: string): number {
  const first = unit[0].toLowerCase()
  if (first === 'h') return Math.round(value * 3600)
  if (first === 'm') return Math.round(value * 60)
  return Math.round(value)
}

function shortUnitLabel(unit: string): 'hr' | 'min' | 'sec' {
  const first = unit[0].toLowerCase()
  if (first === 'h') return 'hr'
  if (first === 'm') return 'min'
  return 'sec'
}

function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n)
}

/**
 * Extracts a stated duration in whole minutes for step timeline metadata,
 * or `null` if the text states none. Never invents a number.
 *
 * "for 5-7 minutes" resolves to the upper bound (7): a step that might
 * take 7 minutes occupies 7 minutes of a timeline slot, so the pessimistic
 * end is the honest one to schedule against, not the average.
 */
export function parseDurationMinutes(text: string): number | null {
  const lower = text.toLowerCase()

  const range = lower.match(RANGE_RE)
  if (range) return unitToMinutes(Number(range[2]), range[3])

  const hourMin = lower.match(HOUR_MIN_RE)
  if (hourMin) {
    const hours = Number(hourMin[1])
    const minutes = hourMin[2] ? Number(hourMin[2]) : 0
    return Math.round(hours * 60 + minutes)
  }

  // "let rest for half an hour" / "proof for an hour" — a stated duration
  // that never spells out a digit. Checked after the digit-based forms
  // (so "1 hour" etc. take the digit path) but before plain minutes/
  // seconds, which don't apply here at all.
  if (HALF_HOUR_RE.test(lower)) return 30
  if (BARE_HOUR_RE.test(lower)) return 60

  const min = lower.match(PLAIN_MINUTES_RE)
  if (min) return Math.round(Number(min[1]))

  const sec = lower.match(PLAIN_SECONDS_RE)
  if (sec) return unitToMinutes(Number(sec[1]), 'seconds')

  return null
}

// ── timer span detection (§3.1.4) ──────────────────────────────────────

const MOD_OPT = '(?:(?:more|additional|extra)\\s+)?'

const COMBINED_SPAN_RE = new RegExp(
  '(?:' +
    // 1=rangeMin, 2=rangeMax, 3=rangeUnit
    `(\\d+(?:\\.\\d+)?)\\s*(?:-|–|—|to)\\s*(\\d+(?:\\.\\d+)?)\\s*${MOD_OPT}(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\\b|` +
    // 4=hours, 5=optional minutes
    `(\\d+(?:\\.\\d+)?)\\s*${MOD_OPT}(?:hours?|hrs?|hr)\\b(?:\\s*(?:and\\s+)?(\\d+(?:\\.\\d+)?)\\s*${MOD_OPT}(?:minutes?|mins?|min)\\b)?|` +
    // 6=half an hour
    `\\b(half\\s+(?:an|a)\\s+hour)\\b|` +
    // 7=an hour
    `\\b(an?\\s+hour)\\b|` +
    // 8=a full minute
    `\\b(a\\s+full\\s+minute)\\b|` +
    // 9=plain minutes
    `(\\d+(?:\\.\\d+)?)\\s*${MOD_OPT}(?:minutes?|mins?|min)\\b|` +
    // 10=plain seconds
    `(\\d+(?:\\.\\d+)?)\\s*${MOD_OPT}(?:seconds?|secs?|sec)\\b` +
    ')' +
    // 11=optional per-side suffix
    '(\\s*(?:per\\s+side|on\\s+each\\s+side|each\\s+side)\\b)?',
  'gi',
)

/**
 * Imperative cooking verbs ordered so specific multi-word forms are checked
 * alongside single-word forms; whichever occurs latest (nearest before the
 * time span in the clause) wins.
 *
 * Lookbehinds/lookaheads exclude common noun/adjective collisions verified
 * against all 325 production recipe steps:
 * - "medium-high heat" / "over low heat" (noun, not the verb "Heat")
 * - "golden brown" / "dark brown" (adjective, not the verb "Brown")
 * - "grill pan" (equipment noun, not the verb "Grill")
 * - "just set" / "barely set" (adjective, not the verb "Set")
 * - "reduce the heat" (heat adjustment, not reducing a liquid)
 */
const COOK_VERB_PATTERNS: ReadonlyArray<readonly [string, string]> = [
  ['stir-fry', 'Stir-fry'],
  ['pan-fry', 'Pan-fry'],
  ['deep-fry', 'Deep-fry'],
  ['air-fry', 'Air-fry'],
  ['slow\\s+cook', 'Slow cook'],
  ['cook\\s+and\\s+stir', 'Cook'],
  ['remove\\s+from\\s+(?:the\\s+)?heat', 'Rest'],
  ['let\\s+(?:[a-z]+\\s+){0,3}set', 'Set'],
  ['set\\s+aside', 'Rest'],
  ['simmer', 'Simmer'],
  ['bake', 'Bake'],
  ['roast', 'Roast'],
  ['broil', 'Broil'],
  ['grill(?!\\s+pan\\b)', 'Grill'],
  ['griddle', 'Griddle'],
  ['sear', 'Sear'],
  ['(?<!(?:golden|light|lightly|dark|deeply|until)\\s+)brown', 'Brown'],
  ['sauté', 'Sauté'],
  ['saute', 'Sauté'],
  ['fry', 'Fry'],
  ['boil', 'Boil'],
  ['blanch', 'Blanch'],
  ['steam', 'Steam'],
  ['poach', 'Poach'],
  ['braise', 'Braise'],
  ['stew', 'Stew'],
  ['(?<!to\\s+)reduce(?!\\s+(?:the\\s+)?heat\\b)', 'Reduce'],
  ['caramelize', 'Caramelize'],
  ['toast', 'Toast'],
  ['char', 'Char'],
  ['torch', 'Torch'],
  ['sweep', 'Torch'],
  ['scramble', 'Scramble'],
  ['(?<!until\\s+(?:fully\\s+)?)melt', 'Melt'],
  ['reheat', 'Reheat'],
  ['(?<!(?:high|medium|low|from|off|on|over|the)\\s+)heat', 'Heat'],
  ['(?:continue\\s+cooking|keep\\s+cooking|cook)', 'Cook'],
  ['marinate', 'Marinate'],
  ['brine', 'Brine'],
  ['soak', 'Soak'],
  ['steep', 'Steep'],
  ['proof', 'Proof'],
  ['rise', 'Rise'],
  ['rest', 'Rest'],
  ['chill', 'Chill'],
  ['refrigerate', 'Chill'],
  ['freeze', 'Freeze'],
  ['cool', 'Cool'],
  ['let\\s+(?:it\\s+)?stand', 'Rest'],
  ['let\\s+sit', 'Rest'],
  ['drain', 'Drain'],
  ['rinse', 'Rinse'],
  ['knead', 'Knead'],
  ['massage', 'Massage'],
  ['(?:continue\\s+working|work)', 'Work'],
  ['whisk', 'Whisk'],
  ['blend', 'Blend'],
  ['pulse', 'Pulse'],
  ['(?<!lightly\\s+)beat', 'Beat'],
  ['whip', 'Whip'],
  ['toss', 'Toss'],
  ['stir', 'Stir'],
  ['mix', 'Mix'],
]

const FALLBACK_PARTICIPLES: ReadonlyArray<readonly [string, string]> = [
  ['simmering', 'Simmer'],
  ['baking', 'Bake'],
  ['roasting', 'Roast'],
  ['frying', 'Fry'],
  ['boiling', 'Boil'],
  ['cooking', 'Cook'],
  ['tossing', 'Toss'],
  ['stirring', 'Stir'],
  ['kneading', 'Knead'],
  ['working', 'Work'],
]

function findNearestVerb(clause: string): string | null {
  let bestIdx = -1
  let bestLabel: string | null = null
  const lower = clause.toLowerCase()

  for (const [pattern, label] of COOK_VERB_PATTERNS) {
    const re = new RegExp(`(?<![a-zA-Z0-9-])(?:${pattern})(?![a-zA-Z0-9-])`, 'gi')
    for (const m of lower.matchAll(re)) {
      if (m.index !== undefined && m.index >= bestIdx) {
        bestIdx = m.index
        bestLabel = label
      }
    }
  }
  if (bestLabel) return bestLabel

  for (const [term, label] of FALLBACK_PARTICIPLES) {
    const re = new RegExp(`(?<![a-zA-Z0-9-])${term}(?![a-zA-Z0-9-])`, 'gi')
    for (const m of lower.matchAll(re)) {
      if (m.index !== undefined && m.index >= bestIdx) {
        bestIdx = m.index
        bestLabel = label
      }
    }
  }
  return bestLabel
}

/**
 * Detects all actionable timer spans in a step's prose (§3.1.4).
 *
 * Range rule: `minSec` is the lower bound (where the alarm fires so the cook
 * checks doneness early) and `maxSec` is the upper bound.
 *
 * Rejects false positives:
 * - Temperatures (`375°F`), dimensions (`2-inch`), weights (`40-ounce`), counts (`3 eggs`)
 * - `"minute steak"`
 * - Back-references to a completed timer (`"After the 30 minutes, stir..."`)
 * - Relative package offsets (`"2 minutes short of the package time"`)
 * - Cadence intervals (`"2 seconds between pops"`)
 */
export function detectTimerSpans(text: string): TimerSpan[] {
  const spans: TimerSpan[] = []
  let prevSpanEnd = 0

  for (const m of text.matchAll(COMBINED_SPAN_RE)) {
    const index = m.index ?? 0
    const raw = m[0]
    const before = text.slice(0, index)
    const after = text.slice(index + raw.length)

    // Reject false-positive contexts
    if (/\bafter\s+(?:the\s+)?$/i.test(before)) continue
    if (/^\s*(?:short|shy)\s+of\b/i.test(after)) continue
    if (/^\s*steaks?\b/i.test(after)) continue
    if (/^\s*between\b/i.test(after)) continue

    const perSide = Boolean(m[11])
    let minSec = 0
    let maxSec = 0
    let baseDurationText = ''

    if (m[1] !== undefined && m[2] !== undefined && m[3] !== undefined) {
      // Range: e.g. "5-7 minutes", "30 to 60 seconds", "1-2 hours"
      const low = Number(m[1])
      const high = Number(m[2])
      const unit = m[3]
      if (high < low || low <= 0) continue
      minSec = unitToSeconds(low, unit)
      maxSec = unitToSeconds(high, unit)
      const uLabel = shortUnitLabel(unit)
      baseDurationText = `${formatNumber(low)}–${formatNumber(high)} ${uLabel}`
    } else if (m[4] !== undefined) {
      // Hour (+ optional minutes): e.g. "1 hour 30 minutes", "2 hours"
      const hours = Number(m[4])
      const minutes = m[5] !== undefined ? Number(m[5]) : 0
      if (hours <= 0 && minutes <= 0) continue
      minSec = Math.round(hours * 3600 + minutes * 60)
      maxSec = minSec
      baseDurationText =
        minutes > 0 ? `${formatNumber(hours)} hr ${formatNumber(minutes)} min` : `${formatNumber(hours)} hr`
    } else if (m[6] !== undefined) {
      // "half an hour"
      minSec = 1800
      maxSec = 1800
      baseDurationText = '30 min'
    } else if (m[7] !== undefined) {
      // "an hour"
      minSec = 3600
      maxSec = 3600
      baseDurationText = '1 hr'
    } else if (m[8] !== undefined) {
      // "a full minute"
      minSec = 60
      maxSec = 60
      baseDurationText = '1 min'
    } else if (m[9] !== undefined) {
      // Plain minutes
      const mins = Number(m[9])
      if (mins <= 0) continue
      minSec = Math.round(mins * 60)
      maxSec = minSec
      baseDurationText = `${formatNumber(mins)} min`
    } else if (m[10] !== undefined) {
      // Plain seconds
      const secs = Number(m[10])
      if (secs <= 0) continue
      minSec = Math.round(secs)
      maxSec = minSec
      baseDurationText = `${formatNumber(secs)} sec`
    } else {
      continue
    }

    const durationText = perSide ? `${baseDurationText} (per side)` : baseDurationText

    // Search for the nearest cooking verb in the current sentence/clause
    const sentBoundary = Math.max(
      prevSpanEnd,
      before.lastIndexOf('. ') + 1,
      before.lastIndexOf('! ') + 1,
      before.lastIndexOf('? ') + 1,
    )
    let verb = findNearestVerb(text.slice(sentBoundary, index))
    if (!verb) {
      const fullSentStart = Math.max(0, before.lastIndexOf('. ') + 1)
      verb = findNearestVerb(text.slice(fullSentStart, index))
    }

    spans.push({
      index,
      raw,
      minSec,
      maxSec,
      verb,
      perSide,
      durationText,
    })

    prevSpanEnd = index + raw.length
  }

  return spans
}

/**
 * Formats a detected timer span for a step chip, e.g. "Simmer 25 min",
 * "Bake 5–7 min", or "3 min (per side)".
 */
export function formatTimerChipLabel(span: TimerSpan): string {
  return span.verb ? `${span.verb} ${span.durationText}` : span.durationText
}
