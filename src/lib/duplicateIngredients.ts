/**
 * Pure, dependency-free duplicate/possible-duplicate detection for the
 * recipe ingredient editor (`src/pages/EditRecipe.tsx`). No React, no DOM —
 * a plain array in, a plain array of findings out, so it can be unit-tested
 * without mounting anything.
 *
 * Exists to help work through the ~60-recipe backlog left by the Notion
 * import's ingredient-duplication bug (see CLAUDE.md's newest entry). Three
 * *different* patterns showed up in that data, and they need three
 * different treatments — conflating them would either nag on a deliberate
 * "cornstarch twice" recipe or silently auto-delete something real:
 *
 * 1. `redundant-blank` — same linked ingredient appears more than once and
 *    at least one of those rows is entirely empty (no amount/unit/prep
 *    note). That blank row is import garbage — safe to offer as a one-click
 *    delete.
 * 2. `repeated-use` — same linked ingredient appears more than once and
 *    every row carries real content (e.g. cornstarch in both a marinade and
 *    a sauce). This is correct and must never be touched automatically —
 *    informational only, never a suggested removal.
 * 3. `possible-link` — a *blank* linked row (e.g. a bare "Short-Grain Rice
 *    (Sushi Rice)") coexists with an unlinked free-text row (e.g. "steamed
 *    white rice") that the importer's matcher failed to connect to it. This
 *    is a human judgment call, never automatic — the module only ranks
 *    candidates by lexical similarity so the UI can suggest the likely
 *    pairing first; a suggestion at similarity 0 is still surfaced, because
 *    the whole reason this case exists is that the importer's own matcher
 *    already tried and failed lexically.
 */

import { areCulinarySynonyms } from '../../shared/culinary-synonyms'
import { isBoundedTypoMatch } from '../../shared/ingredient-fuzzy'

/** Minimal structural shape this module needs from an editor ingredient
 * line — deliberately smaller than `EditIngredientLine` in EditRecipe.tsx
 * so this module stays independently testable. `EditIngredientLine` is a
 * structural superset and can be passed directly. */
export interface DuplicateIngredientLine {
  key: string
  ingredientId: number | null
  name: string
  amount: string
  unit: string
  prepNote: string
  /** Non-null means "pending new-ingredient creation" — mutually exclusive
   * with `ingredientId` in the editor. Lines with this set are excluded
   * from `possible-link` candidacy (§ task spec): they're already a
   * deliberate decision, not an importer miss. */
  newAllergens: string[] | null
}

export interface RedundantBlankFinding {
  kind: 'redundant-blank'
  ingredientId: number
  ingredientName: string
  /** Every line in the group, in original order. */
  lineKeys: string[]
  /** The blank line(s) safe to remove — always a strict subset of `lineKeys`,
   * never all of them (one blank row is always kept if the group is
   * entirely blank). */
  removableKeys: string[]
}

export interface RepeatedUseFinding {
  kind: 'repeated-use'
  ingredientId: number
  ingredientName: string
  /** Every line in the group, in original order. Informational only — no
   * removable rows, by design. */
  lineKeys: string[]
}

export interface PossibleLinkCandidate {
  unlinkedKey: string
  unlinkedName: string
  /** Jaccard word-overlap plus a substring bonus, roughly 0..1.25. Not a
   * probability — just a sort key. 0 is a valid, meaningful score (no
   * lexical overlap at all), not "no match": it is still returned. */
  score: number
}

export interface PossibleLinkFinding {
  kind: 'possible-link'
  blankKey: string
  blankIngredientId: number
  blankIngredientName: string
  /** Sorted best-first, capped at `MAX_CANDIDATES_PER_BLANK`. Always
   * non-empty — a blank line with zero unlinked lines in the recipe
   * produces no finding at all. */
  candidates: PossibleLinkCandidate[]
}

export type DuplicateFinding = RedundantBlankFinding | RepeatedUseFinding | PossibleLinkFinding

const MAX_CANDIDATES_PER_BLANK = 4

function isBlank(line: DuplicateIngredientLine): boolean {
  return line.amount.trim() === '' && line.unit.trim() === '' && line.prepNote.trim() === ''
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function wordSet(s: string): Set<string> {
  const n = normalize(s)
  return n === '' ? new Set() : new Set(n.split(' '))
}

/** Jaccard over word sets, plus a small bonus when one normalized string
 * contains the other outright (e.g. "rice" inside "short grain rice sushi
 * rice"). Deliberately simple — this only needs to produce a stable
 * best-first ordering, not a calibrated confidence number. */
function similarity(a: string, b: string): number {
  const na = normalize(a)
  const nb = normalize(b)
  const wa = wordSet(a)
  const wb = wordSet(b)
  let jaccard = 0
  if (wa.size > 0 || wb.size > 0) {
    let intersection = 0
    for (const w of wa) if (wb.has(w)) intersection += 1
    const union = wa.size + wb.size - intersection
    jaccard = union > 0 ? intersection / union : 0
  }
  const substringBonus = na !== '' && nb !== '' && (na.includes(nb) || nb.includes(na)) ? 0.25 : 0
  const synonymBonus = areCulinarySynonyms(a, b) ? 1.0 : 0
  const typoBonus = synonymBonus === 0 && isBoundedTypoMatch(a, b) ? 0.75 : 0
  return jaccard + substringBonus + synonymBonus + typoBonus
}

interface IndexedLine {
  line: DuplicateIngredientLine
  index: number
}

/** Detects the three duplicate/possible-duplicate patterns described in the
 * module header comment. Never mutates `lines`. Findings are returned in a
 * stable order — sorted by the earliest line index each finding touches,
 * with `redundant-blank` before `repeated-use` before `possible-link` as a
 * tiebreak for the (rare) case two findings share the same anchor index. */
export function findDuplicateIngredients(lines: DuplicateIngredientLine[]): DuplicateFinding[] {
  const findings: Array<{ finding: DuplicateFinding; anchorIndex: number; kindRank: number }> = []

  // ── 1 & 2: group by shared, non-null ingredientId ──────────────────────
  const groups = new Map<number, IndexedLine[]>()
  lines.forEach((line, index) => {
    if (line.ingredientId === null) return
    const existing = groups.get(line.ingredientId)
    if (existing) existing.push({ line, index })
    else groups.set(line.ingredientId, [{ line, index }])
  })

  for (const [ingredientId, group] of groups) {
    if (group.length < 2) continue
    const blanks = group.filter((g) => isBlank(g.line))
    const nonBlanks = group.filter((g) => !isBlank(g.line))
    const ingredientName = group[0].line.name
    const lineKeys = group.map((g) => g.line.key)
    const anchorIndex = group[0].index

    if (blanks.length === 0) {
      // All real content — informational only.
      const finding: RepeatedUseFinding = { kind: 'repeated-use', ingredientId, ingredientName, lineKeys }
      findings.push({ finding, anchorIndex, kindRank: 1 })
    } else {
      // At least one blank row. If some rows are real, every blank row is
      // removable. If ALL rows are blank, keep the first and offer the rest.
      const removableKeys = nonBlanks.length > 0 ? blanks.map((g) => g.line.key) : blanks.slice(1).map((g) => g.line.key)
      const finding: RedundantBlankFinding = { kind: 'redundant-blank', ingredientId, ingredientName, lineKeys, removableKeys }
      findings.push({ finding, anchorIndex, kindRank: 0 })
    }
  }

  // ── 3: blank linked lines paired against unlinked free-text lines ──────
  // A blank line whose ingredientId already repeats elsewhere is covered by
  // a `redundant-blank` finding above (the "Vegetable Oil" case) — that's
  // already a complete, correct explanation for it, so it's excluded here
  // rather than also suggesting it as a match for some unrelated unlinked
  // row just because it happens to be the only blank one left over.
  const multiOccurrenceIds = new Set([...groups.entries()].filter(([, g]) => g.length >= 2).map(([id]) => id))

  const unlinkedCandidates = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.ingredientId === null && line.newAllergens === null && line.name.trim() !== '')

  lines.forEach((line, index) => {
    if (line.ingredientId === null || !isBlank(line)) return
    if (multiOccurrenceIds.has(line.ingredientId)) return
    if (unlinkedCandidates.length === 0) return

    const candidates: PossibleLinkCandidate[] = unlinkedCandidates
      .map(({ line: unlinked }) => ({
        unlinkedKey: unlinked.key,
        unlinkedName: unlinked.name,
        score: similarity(unlinked.name, line.name),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_CANDIDATES_PER_BLANK)

    const finding: PossibleLinkFinding = {
      kind: 'possible-link',
      blankKey: line.key,
      blankIngredientId: line.ingredientId,
      blankIngredientName: line.name,
      candidates,
    }
    findings.push({ finding, anchorIndex: index, kindRank: 2 })
  })

  findings.sort((a, b) => a.anchorIndex - b.anchorIndex || a.kindRank - b.kindRank)
  return findings.map((f) => f.finding)
}
