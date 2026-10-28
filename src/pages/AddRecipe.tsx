/**
 * §6.8 — "paste a URL → scraper → parse → confirm". Three ways in, one
 * confirmation screen.
 *
 * Design rules this screen is bound by:
 *
 * - **Hide the machinery** (CLAUDE.md). The server returns a `confidence`
 *   enum per ingredient line; this screen never shows it. 'exact' | 'alias' |
 *   'contained' render as an ordinary matched line; 'ambiguous' | 'none'
 *   render as "needs you". A user should never see the word "ambiguous", let
 *   alone "contained".
 * - **Maizah is the acceptance test.** If a screen needs explaining, it's a
 *   bug — so the confirm step is a list of ingredients with taps, not a form
 *   of database fields.
 * - **Nothing is written until confirmed** (§6.8). The preview endpoints
 *   write nothing at all; the save is one `recipe.create` op.
 * - **Never dropped.** Every line is saved, always — as a link when we have
 *   one, as plain text when we don't. An undecided line defaults to text
 *   rather than blocking the save.
 *
 * Steps are shown read-only here, deliberately. They arrive already carrying
 * §6.12b/D-21's four timeline fields (duration, passive, station,
 * dependencies), parsed server-side from the step text. Letting someone edit
 * the text on this screen without re-parsing would leave those fields
 * describing a sentence that no longer exists — silently corrupting exactly
 * the data D-21 exists to protect. Authoring happens in the paste/manual
 * step; changing a saved recipe is `recipe.update`, which has no UI yet.
 */
import { useState } from 'react'
import {
  ImportError,
  OfflineError,
  UnauthorizedError,
  importFromText,
  importFromUrl,
  lineNeedsDecision,
  submitOp,
  type ImportLine,
  type ImportPreview,
} from '../lib/api'
import { uniqueSlug } from '../lib/slug'
import { navigate } from '../router'

type Stage = 'start' | 'paste' | 'confirm'

/** What the user decided to do with one ingredient line. */
type Decision =
  | { kind: 'linked'; ingredientId: number; name: string }
  | { kind: 'new'; name: string; allergens: string[] }
  | { kind: 'text' }

function initialDecision(line: ImportLine): Decision {
  if (!lineNeedsDecision(line) && line.ingredientId !== null && line.ingredientName !== null) {
    return { kind: 'linked', ingredientId: line.ingredientId, name: line.ingredientName }
  }
  // Undecided lines default to plain text so the save is never blocked and
  // nothing is ever lost — the user upgrades them by tapping, if they want to.
  return { kind: 'text' }
}

/**
 * The name to store for a line we couldn't link, and the name to give a
 * brand-new ingredient.
 *
 * NOT the raw source line. Found live importing from Budget Bytes, which
 * embeds per-ingredient costs and footnote markers directly in its ingredient
 * text: "8 oz angel hair pasta*** ($0.54)". Storing that raw would put a
 * price and a stray "***" in the recipe's ingredient list forever, and
 * duplicate the amount — which already lives in its own column, so the recipe
 * would render "8 oz | 8 oz angel hair pasta*** ($0.54)".
 *
 * The server's parser already strips parentheticals into `descriptor`; this
 * additionally drops trailing footnote markers. Falls back to the raw line
 * rather than ever returning empty, since a line with no text and no link is
 * rejected outright (and would roll back the whole recipe).
 */
function ingredientName(line: ImportLine): string {
  const cleaned = line.descriptor.replace(/[*†‡\s]+$/g, '').trim()
  return cleaned.length > 0 ? cleaned : line.raw
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s*/, '').replace(/^\s*\d+[.)]\s*/, '').trim())
    .filter((l) => l.length > 0)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      {/* neutral-600, not -500: -500 measured ~3.6:1 against this
          background, under WCAG AA's 4.5:1 — same token fixed on every
          other screen this session. */}
      <span className="text-xs font-medium tracking-wide text-neutral-600 uppercase">{label}</span>
      {children}
    </label>
  )
}

// Real bug, found live: the Minutes field ran off the right edge of the
// screen. Root cause was two compounding gaps, neither hypothetical —
//   1. No `w-full`. A bare <input> has no intrinsic width tied to its
//      container; it renders at the browser's default (~20 characters).
//      Two such inputs side by side in a `flex gap-3` row (Serves +
//      Minutes) both wanting ~180px on a ~370px-wide phone overflow the
//      row outright, and the second one is what visibly runs off-screen.
//   2. `text-sm` is 14px. iOS Safari auto-zooms the viewport on focusing
//      any input under 16px, which — on top of #1 — is what made the
//      layout look actively broken rather than merely cramped once tapped.
// `w-full` (below) plus `min-w-0` on each flex-1 wrapper (see the Serves/
// Minutes row) fixes #1; `text-base` fixes #2.
const inputClass =
  'w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-800 placeholder:text-neutral-600 focus:border-accent-500 focus:outline-none'

export function AddRecipe({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [stage, setStage] = useState<Stage>('start')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)

  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteIngredients, setPasteIngredients] = useState('')
  const [pasteSteps, setPasteSteps] = useState('')

  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [origin, setOrigin] = useState<'Web' | 'Manual'>('Web')
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [title, setTitle] = useState('')
  const [servings, setServings] = useState('')
  const [cookTime, setCookTime] = useState('')

  function enterConfirm(p: ImportPreview, from: 'Web' | 'Manual') {
    setPreview(p)
    setOrigin(from)
    setDecisions(p.lines.map(initialDecision))
    setTitle(p.draft.title ?? '')
    setServings(p.draft.servings === null ? '' : String(p.draft.servings))
    setCookTime(p.draft.cookTimeMinutes === null ? '' : String(p.draft.cookTimeMinutes))
    setStage('confirm')
  }

  /** Every network call on this screen funnels through here for one error policy. */
  async function run(fn: () => Promise<ImportPreview>, from: 'Web' | 'Manual') {
    setBusy(true)
    setError(null)
    setOffline(false)
    try {
      enterConfirm(await fn(), from)
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized()
      else if (err instanceof OfflineError) setOffline(true)
      else if (err instanceof ImportError) {
        setError(err.message)
        // §6.8/R4 make paste a first-class fallback, not a dead end: a page
        // with no readable recipe data hands the user straight to it, with
        // whatever they typed preserved.
        if (err.reason === 'no_recipe_found') setStage('paste')
      } else setError('Something went wrong reading that page.')
    }
    setBusy(false)
  }

  async function save() {
    if (!preview) return
    setBusy(true)
    setError(null)

    const newIngredients = decisions.flatMap((d) => (d.kind === 'new' ? [{ name: d.name, containsAllergens: d.allergens }] : []))

    const ingredients = preview.lines.map((line, i) => {
      const d = decisions[i]
      return {
        ingredientId: d.kind === 'linked' ? d.ingredientId : undefined,
        ingredientName: d.kind === 'new' ? d.name : undefined,
        // Always sent, whatever else is set. The server rejects a line with
        // none of the three, and a rejection rolls back the whole recipe.
        displayText: ingredientName(line),
        amount: line.amount,
        unit: line.unit,
        prepNote: line.prepNote,
      }
    })

    const slug = uniqueSlug(title)
    const ok = await submitOp('recipe.create', {
      slug,
      title: title.trim(),
      origin,
      servings: servings === '' ? undefined : Number(servings),
      cookTimeMinutes: cookTime === '' ? undefined : Number(cookTime),
      cookTimeSource: cookTime === '' ? undefined : preview.cookTimeSource,
      sourceUrl: preview.draft.sourceUrl,
      notes: preview.draft.notes,
      newIngredients,
      ingredients,
      steps: preview.steps.map((s) => ({
        text: s.text,
        durationMinutes: s.durationMinutes,
        isPassive: s.isPassive,
        dependsOnSteps: s.dependsOnSteps,
        station: s.station,
        partLabel: s.partLabel,
      })),
    })

    setBusy(false)
    if (ok) navigate(`/recipes/${slug}`)
    else setError("Couldn't save that recipe. Check the title and try again.")
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 sm:px-6 lg:pt-8 lg:pb-10">
        <p className="text-center text-sm text-neutral-700">Adding a recipe needs a connection — it has to fetch the page and check your ingredients.</p>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-4 pb-28 sm:px-6 lg:pt-8 lg:pb-10">
      <h1 className="text-xl font-medium text-neutral-800">Add a recipe</h1>

      {error && <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{error}</p>}

      {stage === 'start' && (
        <div className="flex flex-col gap-4">
          <Field label="Recipe link">
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              className={inputClass}
            />
          </Field>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={busy || url.trim().length === 0}
              onClick={() => run(() => importFromUrl(url.trim()), 'Web')}
              className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
            >
              {busy ? 'Reading the page…' : 'Import'}
            </button>
          </div>
          <div className="flex flex-col gap-1 pt-2 text-sm">
            {/* Previously two buttons here: "Paste the text instead" (real,
                functional) and "Type it in myself" (a dead end — it jumped
                straight to the confirm screen with a hardcoded empty
                preview, which has no ingredient/step entry UI at all, so it
                could only ever save a title with nothing in it). Both
                typing and pasting work fine in the same textareas below, so
                one correctly-labeled entry point replaces both. */}
            <button type="button" onClick={() => setStage('paste')} className="self-start py-3 text-accent-800 hover:underline">
              Enter it myself
            </button>
          </div>
        </div>
      )}

      {stage === 'paste' && (
        <div className="flex flex-col gap-4">
          <Field label="Name">
            <input value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} className={inputClass} placeholder="Garlic Noodles" />
          </Field>
          <Field label="Ingredients — one per line">
            <textarea
              value={pasteIngredients}
              onChange={(e) => setPasteIngredients(e.target.value)}
              rows={8}
              className={inputClass}
              placeholder={'2 tbsp oyster sauce\n4 cloves garlic, minced'}
            />
          </Field>
          <Field label="Steps — one per line">
            <textarea value={pasteSteps} onChange={(e) => setPasteSteps(e.target.value)} rows={8} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={busy || pasteTitle.trim().length === 0}
              onClick={() =>
                run(
                  () =>
                    importFromText({
                      title: pasteTitle.trim(),
                      ingredientLines: splitLines(pasteIngredients),
                      stepTexts: splitLines(pasteSteps),
                      sourceUrl: url.trim() || null,
                    }),
                  'Manual',
                )
              }
              className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
            >
              {busy ? 'Checking ingredients…' : 'Continue'}
            </button>
            <button type="button" onClick={() => setStage('start')} className="py-3 text-sm text-neutral-600 hover:underline">
              Back
            </button>
          </div>
        </div>
      )}

      {stage === 'confirm' && preview && (
        <ConfirmStep
          preview={preview}
          decisions={decisions}
          setDecisions={setDecisions}
          title={title}
          setTitle={setTitle}
          servings={servings}
          setServings={setServings}
          cookTime={cookTime}
          setCookTime={setCookTime}
          busy={busy}
          onSave={save}
          onBack={() => setStage('start')}
        />
      )}
    </div>
  )
}

function ConfirmStep({
  preview,
  decisions,
  setDecisions,
  title,
  setTitle,
  servings,
  setServings,
  cookTime,
  setCookTime,
  busy,
  onSave,
  onBack,
}: {
  preview: ImportPreview
  decisions: Decision[]
  setDecisions: (d: Decision[]) => void
  title: string
  setTitle: (v: string) => void
  servings: string
  setServings: (v: string) => void
  cookTime: string
  setCookTime: (v: string) => void
  busy: boolean
  onSave: () => void
  onBack: () => void
}) {
  function setDecision(index: number, decision: Decision) {
    setDecisions(decisions.map((d, i) => (i === index ? decision : d)))
  }

  const pending = preview.lines.filter((line, i) => lineNeedsDecision(line) && decisions[i]?.kind === 'text').length

  return (
    <div className="flex flex-col gap-5">
      {/* Warnings are never dismissible — the peanut one especially. D6 is
          the household's one absolute rule, and this importer is the first
          path that can introduce a peanut ingredient at all. */}
      {preview.warnings.map((w) => (
        <p
          key={w}
          className={`rounded-lg border p-3 text-sm ${
            w.toLowerCase().includes('peanut')
              ? 'border-red-300 bg-red-50 font-medium text-red-900'
              : 'border-neutral-200 bg-neutral-50 text-neutral-700'
          }`}
        >
          {w}
        </p>
      ))}

      <Field label="Name">
        <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
      </Field>

      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <Field label="Serves">
            <input value={servings} onChange={(e) => setServings(e.target.value)} inputMode="numeric" className={inputClass} />
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field label="Minutes">
            <input value={cookTime} onChange={(e) => setCookTime(e.target.value)} inputMode="numeric" className={inputClass} />
          </Field>
        </div>
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-700">
          Ingredients{' '}
          {pending > 0 && <span className="font-normal text-neutral-600">· {pending} to look at</span>}
        </h2>
        {preview.lines.length === 0 && <p className="text-sm text-neutral-600">None yet.</p>}
        {preview.lines.map((line, i) => (
          <IngredientRow key={`${line.raw}-${i}`} line={line} decision={decisions[i]} onDecide={(d) => setDecision(i, d)} />
        ))}
      </section>

      {preview.steps.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-neutral-700">Steps</h2>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-neutral-700">
            {preview.steps.map((s) => (
              <li key={s.stepNumber}>
                {s.partLabel && <span className="mr-1.5 font-medium text-neutral-800">{s.partLabel}:</span>}
                {s.text}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          disabled={busy || title.trim().length === 0}
          onClick={onSave}
          className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save recipe'}
        </button>
        <button type="button" onClick={onBack} className="py-3 text-sm text-neutral-600 hover:underline">
          Start over
        </button>
      </div>
    </div>
  )
}

function IngredientRow({ line, decision, onDecide }: { line: ImportLine; decision: Decision | undefined; onDecide: (d: Decision) => void }) {
  const needs = lineNeedsDecision(line) && decision?.kind === 'text'

  return (
    <div className={`rounded-lg border p-3 ${needs ? 'border-accent-300 bg-accent-50' : 'border-neutral-200'}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-neutral-800">{line.raw}</span>
        {/* neutral-600, not -500: this is the exact signal a user needs to
            trust the parser matched the right ingredient. */}
        {decision?.kind === 'linked' && <span className="shrink-0 text-xs text-neutral-600">{decision.name}</span>}
        {decision?.kind === 'new' && <span className="shrink-0 text-xs text-accent-700">new ingredient</span>}
      </div>

      {needs && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {line.suggestions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onDecide({ kind: 'linked', ingredientId: s.id, name: s.name })}
              className="rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-3 text-xs text-neutral-700 hover:border-accent-400"
            >
              {s.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onDecide({ kind: 'new', name: ingredientName(line), allergens: line.suggestedAllergens })}
            className="rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-3 text-xs text-neutral-700 hover:border-accent-400"
          >
            Add “{ingredientName(line)}”
          </button>
          <span className="text-xs text-neutral-600">or leave it as written</span>
        </div>
      )}

      {/* The one place machinery is allowed to surface, because it's a safety
          control rather than plumbing: what a brand-new ingredient will be
          recorded as containing. Pre-ticked from the name, confirmed by a
          human — the importer never decides a dietary RULE (Phase 3's
          0005/0006 lesson), only composition. */}
      {decision?.kind === 'new' && line.suggestedAllergens.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {line.suggestedAllergens.map((a) => {
            const on = decision.allergens.includes(a)
            return (
              <button
                key={a}
                type="button"
                onClick={() =>
                  onDecide({
                    ...decision,
                    allergens: on ? decision.allergens.filter((x) => x !== a) : [...decision.allergens, a],
                  })
                }
                className={`rounded-full border px-2.5 py-3 text-xs ${
                  on ? 'border-accent-400 bg-accent-50 text-accent-800' : 'border-neutral-300 text-neutral-600 hover:border-accent-400'
                }`}
              >
                {on ? '✓ ' : ''}Contains {a.replace('_', ' ')}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
