import type { RecipeComponentView, RecipeStepView } from '../api'
import { SINGLE_PART_ID } from './session'

export interface CookPartStep extends RecipeStepView {
  /** 1-indexed step number within this part (1..N). */
  stepNumber: number
  /** Original stepNumber from the recipe_steps table. */
  originalStepNumber: number
}

export interface CookPart {
  /** Stable within a recipe: 'c:' + componentSlug | 'p:' + normalizedLabel | 'p:_' */
  id: string
  /** 'Ragù' | 'Sauce' | 'Pasta & bake' | 'Steps' | recipe.title */
  label: string
  source: 'component' | 'header' | 'single'
  /** Re-indexed 1..N within the part for display; originalStepNumber preserved on each step. */
  steps: CookPartStep[]
}

export interface BuildCookPartsInput {
  title: string
  steps: RecipeStepView[]
  components?: RecipeComponentView[]
}

function normalizePartSlug(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || '_'
  )
}

function reindexSteps(steps: RecipeStepView[]): CookPartStep[] {
  return steps.map((step, index) => ({
    ...step,
    stepNumber: index + 1,
    originalStepNumber: step.stepNumber,
  }))
}

/**
 * §2.3.1: Unifies component recipes (`recipe_components`) and inline step
 * section headers (`recipe_steps.part_label`) into one ordered list of parts:
 *
 * 1. Required components not in stock (`isRequired && !inStock`) that have
 *    steps become parts first, in `recipe_components` order, labeled with
 *    the component's `title`.
 * 2. The parent recipe's own steps are grouped by `partLabel` in order of
 *    first appearance. Steps with `partLabel == null` form a part labeled
 *    `"Steps"` — unless there is only 1 part in the whole cook, in which
 *    case `parts.length === 1` and single-part mode applies.
 * 3. Only 1 part in total → single-part mode (`id: 'p:_'`, `label: recipe.title`,
 *    `source: 'single'`).
 */
export function buildCookParts(recipe: BuildCookPartsInput): CookPart[] {
  const rawParts: CookPart[] = []

  for (const comp of recipe.components ?? []) {
    if (!comp.isRequired || comp.inStock) continue
    const compSteps = comp.steps ?? []
    if (compSteps.length === 0) continue
    rawParts.push({
      id: `c:${comp.slug}`,
      label: comp.title,
      source: 'component',
      steps: reindexSteps(compSteps),
    })
  }

  const headerGroups: Array<{ label: string | null; steps: RecipeStepView[] }> = []
  const groupByKey = new Map<string, { label: string | null; steps: RecipeStepView[] }>()

  for (const step of recipe.steps) {
    const rawLabel = step.partLabel?.trim() || null
    const key = rawLabel === null ? '__null__' : rawLabel.toLowerCase()
    let group = groupByKey.get(key)
    if (!group) {
      group = { label: rawLabel, steps: [] }
      groupByKey.set(key, group)
      headerGroups.push(group)
    }
    group.steps.push(step)
  }

  for (const group of headerGroups) {
    if (group.steps.length === 0) continue
    if (group.label === null) {
      rawParts.push({
        id: SINGLE_PART_ID,
        label: 'Steps',
        source: 'header',
        steps: reindexSteps(group.steps),
      })
    } else {
      rawParts.push({
        id: `p:${normalizePartSlug(group.label)}`,
        label: group.label,
        source: 'header',
        steps: reindexSteps(group.steps),
      })
    }
  }

  if (rawParts.length === 0) {
    return [
      {
        id: SINGLE_PART_ID,
        label: recipe.title,
        source: 'single',
        steps: [],
      },
    ]
  }

  if (rawParts.length === 1) {
    return [
      {
        id: SINGLE_PART_ID,
        label: recipe.title,
        source: 'single',
        steps: rawParts[0].steps,
      },
    ]
  }

  return rawParts
}

/**
 * Returns the titles of required components that are already in stock
 * (`isRequired && inStock`), surfaced in the F13-lite Overview sheet as
 * `"Using your <Title> from the fridge"` (§2.3.1).
 */
export function getStockedComponentTitles(components?: RecipeComponentView[]): string[] {
  if (!components) return []
  return components.filter((c) => c.isRequired && c.inStock).map((c) => c.title)
}

/**
 * §3.1.5: Summed duration summary for a part in the Overview sheet, split
 * active vs. passive from `isPassive` (e.g. `"~20m active · 25m hands-off"`).
 */
export function formatPartDurationSummary(part: Pick<CookPart, 'steps'>): string {
  let activeMinutes = 0
  let passiveMinutes = 0
  for (const step of part.steps) {
    const d = step.durationMinutes ?? 0
    if (d <= 0) continue
    if (step.isPassive) passiveMinutes += d
    else activeMinutes += d
  }

  const activePart = activeMinutes > 0 ? `~${Math.round(activeMinutes)}m active` : null
  const passivePart = passiveMinutes > 0 ? `${activePart ? '' : '~'}${Math.round(passiveMinutes)}m hands-off` : null

  if (activePart && passivePart) return `${activePart} · ${passivePart}`
  if (activePart) return activePart
  if (passivePart) return passivePart
  return `${part.steps.length} ${part.steps.length === 1 ? 'step' : 'steps'}`
}

const THIRD_PERSON_VERBS: Record<string, string> = {
  simmer: 'simmers',
  bake: 'bakes',
  roast: 'roasts',
  boil: 'boils',
  cook: 'cooks',
  rest: 'rests',
  marinate: 'marinates',
  chill: 'chills',
  cool: 'cools',
  freeze: 'freezes',
  rise: 'rises',
  proof: 'proofs',
  steep: 'steeps',
  soak: 'soaks',
  steam: 'steams',
  braise: 'braises',
  fry: 'fries',
  broil: 'broils',
  grill: 'grills',
  sear: 'sears',
  toast: 'toasts',
  reduce: 'reduces',
  sit: 'sits',
  stand: 'stands',
}

/**
 * Converts a timer label (e.g. `"Simmer"`, `"Bake"`, `"Step 2"`) or step text
 * into a 3rd-person singular verb for the F13-lite `"While this <verb> → ..."`
 * prompt (§3.1.5).
 */
export function formatWhileYouWaitVerb(timerLabel: string, stepText?: string): string {
  const firstWord = timerLabel.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  if (THIRD_PERSON_VERBS[firstWord]) {
    return THIRD_PERSON_VERBS[firstWord]
  }
  if (stepText) {
    const lower = stepText.toLowerCase()
    for (const [base, inflected] of Object.entries(THIRD_PERSON_VERBS)) {
      if (new RegExp(`\\b${base}(?:s|ing|ed)?\\b`).test(lower)) {
        return inflected
      }
    }
  }
  return 'cooks'
}

