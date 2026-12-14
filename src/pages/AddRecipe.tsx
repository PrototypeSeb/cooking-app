/**
 * §6.8 — "paste a URL → scraper → parse → confirm". Four ways in (web link,
 * cookbook photo OCR, social video caption, manual entry), one confirmation screen.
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
 * - **Nothing is written until confirmed** (§6.8, PRD-EXPANSION §3.6). The preview
 *   endpoints write nothing at all; the save is one `recipe.create` op.
 * - **Never dropped.** Every line is saved, always — as a link when we have
 *   one, as plain text when we don't. An undecided line defaults to text
 *   rather than blocking the save.
 *
 * Phase E7 (Frictionless Ingestion):
 * - Microdata fallback on web scraper.
 * - Cookbook vision OCR endpoint.
 * - Social video transcript and caption extraction.
 * - Surface partLabel section groupings with splitting and part editing in ConfirmStep.
 */
import { useEffect, useRef, useState } from 'react'
import {
  ImportError,
  OfflineError,
  UnauthorizedError,
  fetchIngredientMaster,
  importFromOcr,
  importFromSocialText,
  importFromText,
  importFromUrl,
  lineNeedsDecision,
  searchIngredients,
  submitOp,
  uploadRecipePhoto,
  type ImportLine,
  type ImportPreview,
  type ImportStep,
  type IngredientMasterItem,
  type IngredientSearchResult,
} from '../lib/api'
import { findSimilarMasterMatch } from '../../shared/ingredient-fuzzy'
import { matchesIngredientSearch, titleCaseIngredientName } from '../../shared/ingredients'
import { prepareOcrImage } from '../lib/photo'
import { uniqueSlug } from '../lib/slug'
import { navigate } from '../router'

type Stage = 'start' | 'paste' | 'confirm'
type StartTab = 'link' | 'camera' | 'social'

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
 */
function ingredientName(line: ImportLine): string {
  const cleaned = line.descriptor.replace(/[*†‡\s]+$/g, '').trim()
  const raw = cleaned.length > 0 ? cleaned : line.raw
  return titleCaseIngredientName(raw)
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
      <span className="text-xs font-medium tracking-wide text-neutral-600 uppercase">{label}</span>
      {children}
    </label>
  )
}

const inputClass =
  'w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-800 placeholder:text-neutral-600 focus:border-accent-500 focus:outline-none'

export function AddRecipe({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [stage, setStage] = useState<Stage>('start')
  const [startTab, setStartTab] = useState<StartTab>('link')
  const [url, setUrl] = useState('')
  const [socialText, setSocialText] = useState('')
  const [socialUrl, setSocialUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyMessage, setBusyMessage] = useState('Reading…')
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteIngredients, setPasteIngredients] = useState('')
  const [pasteSteps, setPasteSteps] = useState('')

  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [steps, setSteps] = useState<ImportStep[]>([])
  const [origin, setOrigin] = useState<'Web' | 'Manual'>('Web')
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [title, setTitle] = useState('')
  const [servings, setServings] = useState('')
  const [cookTime, setCookTime] = useState('')
  const [includeCoverPhoto, setIncludeCoverPhoto] = useState(true)
  const [masterIngredients, setMasterIngredients] = useState<IngredientMasterItem[]>([])

  function enterConfirm(p: ImportPreview, from: 'Web' | 'Manual') {
    setPreview(p)
    setSteps(p.steps)
    setOrigin(from)
    setDecisions(p.lines.map(initialDecision))
    setTitle(p.draft.title ?? '')
    setServings(p.draft.servings === null ? '' : String(p.draft.servings))
    setCookTime(p.draft.cookTimeMinutes === null ? '' : String(p.draft.cookTimeMinutes))
    setIncludeCoverPhoto(Boolean(p.draft.imageUrl))
    setStage('confirm')
    fetchIngredientMaster()
      .then(setMasterIngredients)
      .catch(() => {})
  }

  /** Every network call on this screen funnels through here for one error policy. */
  async function run(fn: () => Promise<ImportPreview>, from: 'Web' | 'Manual', message = 'Reading…') {
    setBusy(true)
    setBusyMessage(message)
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
      } else setError('Something went wrong importing that recipe.')
    }
    setBusy(false)
  }

  async function handleImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      setBusy(true)
      setBusyMessage('Preparing photo…')
      setError(null)
      const dataUrl = await prepareOcrImage(file)
      await run(() => importFromOcr(dataUrl), 'Manual', 'Scanning cookbook page…')
    } catch (err) {
      setError((err as Error).message || 'Failed to process photo.')
      setBusy(false)
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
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
      steps: steps.map((s, idx) => ({
        text: s.text,
        durationMinutes: s.durationMinutes,
        isPassive: s.isPassive,
        dependsOnSteps: s.dependsOnSteps ?? (idx === 0 || s.partLabel !== steps[idx - 1]?.partLabel ? [] : [idx]),
        station: s.station,
        partLabel: s.partLabel,
      })),
    })

    if (ok && includeCoverPhoto && preview.draft.imageUrl) {
      try {
        await uploadRecipePhoto(slug, { imageUrl: preview.draft.imageUrl, isHero: true })
      } catch (err) {
        console.warn('Cover photo upload failed:', err)
      }
    }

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
        <div className="flex flex-col gap-5">
          {/* Method selector tabs */}
          <div className="flex rounded-lg bg-neutral-100 p-1">
            <button
              type="button"
              onClick={() => setStartTab('link')}
              className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors ${
                startTab === 'link' ? 'bg-neutral-0 text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Recipe Link
            </button>
            <button
              type="button"
              onClick={() => setStartTab('camera')}
              className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors ${
                startTab === 'camera' ? 'bg-neutral-0 text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Scan Cookbook
            </button>
            <button
              type="button"
              onClick={() => setStartTab('social')}
              className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors ${
                startTab === 'social' ? 'bg-neutral-0 text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Social / Caption
            </button>
          </div>

          {startTab === 'link' && (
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
                  onClick={() => run(() => importFromUrl(url.trim()), 'Web', 'Reading the page…')}
                  className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
                >
                  {busy ? busyMessage : 'Import'}
                </button>
              </div>
            </div>
          )}

          {startTab === 'camera' && (
            <div className="flex flex-col gap-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleImageFile}
                className="hidden"
                data-testid="camera-input"
              />
              <div className="rounded-lg border-2 border-dashed border-neutral-300 p-6 text-center">
                <p className="text-sm font-medium text-neutral-800">Photograph a cookbook or handwritten recipe page</p>
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-2 rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
                  >
                    <span>📷</span>
                    {busy ? busyMessage : 'Scan recipe photo'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {startTab === 'social' && (
            <div className="flex flex-col gap-4">
              <Field label="Social video caption or transcript">
                <textarea
                  value={socialText}
                  onChange={(e) => setSocialText(e.target.value)}
                  rows={6}
                  className={inputClass}
                  placeholder="Paste caption or transcript from TikTok, Instagram Reels, or YouTube Shorts…"
                />
              </Field>
              <Field label="Source link (optional)">
                <input
                  type="url"
                  value={socialUrl}
                  onChange={(e) => setSocialUrl(e.target.value)}
                  placeholder="https://tiktok.com/@chef/video/…"
                  className={inputClass}
                />
              </Field>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={busy || socialText.trim().length === 0}
                  onClick={() =>
                    run(
                      () => importFromSocialText(socialText.trim(), socialUrl.trim() || null),
                      'Manual',
                      'Extracting recipe from text…',
                    )
                  }
                  className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
                >
                  {busy ? busyMessage : 'Extract recipe'}
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1 pt-2 text-sm border-t border-neutral-200">
            <button type="button" onClick={() => setStage('paste')} className="self-start py-2 text-accent-800 hover:underline">
              Enter lines manually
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
                  'Checking ingredients…',
                )
              }
              className="rounded-lg bg-accent-700 px-4 py-3 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
            >
              {busy ? busyMessage : 'Continue'}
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
          steps={steps}
          setSteps={setSteps}
          decisions={decisions}
          setDecisions={setDecisions}
          title={title}
          setTitle={setTitle}
          servings={servings}
          setServings={setServings}
          cookTime={cookTime}
          setCookTime={setCookTime}
          includeCoverPhoto={includeCoverPhoto}
          setIncludeCoverPhoto={setIncludeCoverPhoto}
          masterIngredients={masterIngredients}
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
  steps,
  setSteps,
  decisions,
  setDecisions,
  title,
  setTitle,
  servings,
  setServings,
  cookTime,
  setCookTime,
  includeCoverPhoto,
  setIncludeCoverPhoto,
  masterIngredients,
  busy,
  onSave,
  onBack,
}: {
  preview: ImportPreview
  steps: ImportStep[]
  setSteps: (s: ImportStep[]) => void
  decisions: Decision[]
  setDecisions: (d: Decision[]) => void
  title: string
  setTitle: (v: string) => void
  servings: string
  setServings: (v: string) => void
  cookTime: string
  setCookTime: (v: string) => void
  includeCoverPhoto: boolean
  setIncludeCoverPhoto: (v: boolean) => void
  masterIngredients: IngredientMasterItem[]
  busy: boolean
  onSave: () => void
  onBack: () => void
}) {
  const [editingPartIdx, setEditingPartIdx] = useState<number | null>(null)
  const [partDraft, setPartDraft] = useState('')

  function setDecision(index: number, decision: Decision) {
    setDecisions(decisions.map((d, i) => (i === index ? decision : d)))
  }

  const pending = preview.lines.filter((line, i) => lineNeedsDecision(line) && decisions[i]?.kind === 'text').length

  function updateStepPart(idx: number, newPart: string | null) {
    const trimmed = newPart ? newPart.trim().slice(0, 40) : null
    setSteps(
      steps.map((s, i) => {
        if (i !== idx) return s
        return { ...s, partLabel: trimmed || null }
      }),
    )
    setEditingPartIdx(null)
  }

  function splitStep(idx: number) {
    const s = steps[idx]
    if (!s) return
    const matches = Array.from(s.text.matchAll(/[.!?](\s+)/g))
    let splitPoint = -1
    let matchLen = 1
    if (matches.length > 0) {
      const mid = Math.floor(s.text.length / 2)
      let bestDist = Infinity
      for (const m of matches) {
        if (m.index === undefined) continue
        const dist = Math.abs(m.index - mid)
        if (dist < bestDist) {
          bestDist = dist
          splitPoint = m.index
          matchLen = 1 + (m[1]?.length ?? 1)
        }
      }
    }
    if (splitPoint !== -1) {
      const firstText = s.text.slice(0, splitPoint + 1).trim()
      const secondText = s.text.slice(splitPoint + matchLen).trim()
      if (firstText && secondText) {
        const newSteps = [
          ...steps.slice(0, idx),
          { ...s, text: firstText },
          { ...s, stepNumber: s.stepNumber + 1, text: secondText },
          ...steps.slice(idx + 1).map((st) => ({ ...st, stepNumber: st.stepNumber + 1 })),
        ]
        setSteps(newSteps)
        return
      }
    }
    // Fallback for single-sentence steps: split at the clause or word boundary
    // closest to the midpoint so we never block on window.prompt in standalone PWA.
    const wordMatches = Array.from(s.text.matchAll(/(?:[,;—]\s+|\s+)/g))
    if (wordMatches.length > 0) {
      const mid = Math.floor(s.text.length / 2)
      let bestMatch = wordMatches[0]
      let bestDist = Infinity
      for (const m of wordMatches) {
        if (m.index === undefined) continue
        const dist = Math.abs(m.index - mid)
        if (dist < bestDist) {
          bestDist = dist
          bestMatch = m
        }
      }
      if (bestMatch.index !== undefined) {
        const firstText = s.text.slice(0, bestMatch.index).trim()
        const secondText = s.text.slice(bestMatch.index + bestMatch[0].length).trim()
        if (firstText && secondText) {
          const newSteps = [
            ...steps.slice(0, idx),
            { ...s, text: firstText },
            { ...s, stepNumber: s.stepNumber + 1, text: secondText },
            ...steps.slice(idx + 1).map((st) => ({ ...st, stepNumber: st.stepNumber + 1 })),
          ]
          setSteps(newSteps)
        }
      }
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Warnings are never dismissible — the peanut one especially. */}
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

      {preview.draft.imageUrl && (
        <div className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <img
            src={preview.draft.imageUrl}
            alt="Scraped cover photo"
            className="h-16 w-16 rounded-md object-cover border border-neutral-300 bg-neutral-100"
          />
          <label className="flex items-center gap-2 text-sm font-medium text-neutral-800 cursor-pointer">
            <input
              type="checkbox"
              checked={includeCoverPhoto}
              onChange={(e) => setIncludeCoverPhoto(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300 text-accent-700 focus:ring-accent-500"
            />
            <span>Include cover photo</span>
          </label>
        </div>
      )}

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
          <IngredientRow
            key={`${line.raw}-${i}`}
            line={line}
            decision={decisions[i]}
            masterIngredients={masterIngredients}
            onDecide={(d) => setDecision(i, d)}
          />
        ))}
      </section>

      {steps.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-neutral-700">Steps</h2>
            <span className="text-xs text-neutral-600">
              {steps.length} {steps.length === 1 ? 'step' : 'steps'}
            </span>
          </div>

          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-neutral-700">
            {steps.map((s, idx) => {
              const prevPart = idx > 0 ? steps[idx - 1]?.partLabel : null
              const isSectionStart = s.partLabel && s.partLabel !== prevPart

              return (
                <li key={s.stepNumber} className="group flex flex-col gap-1 py-1">
                  {isSectionStart && (
                    <div className="flex items-center gap-2 mb-1 -ml-4">
                      <span className="rounded bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-800">
                        {s.partLabel}
                      </span>
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      {s.partLabel && <span className="mr-1.5 font-medium text-neutral-800">{s.partLabel}:</span>}
                      <span>{s.text}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 opacity-80 group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label={`Edit section for step ${s.stepNumber}`}
                        onClick={() => {
                          setEditingPartIdx(idx)
                          setPartDraft(s.partLabel ?? '')
                        }}
                        className="min-h-9 rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-600 hover:border-accent-500"
                      >
                        {s.partLabel ? s.partLabel : '+ Part'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Split step ${s.stepNumber}`}
                        onClick={() => splitStep(idx)}
                        className="min-h-9 rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-600 hover:border-accent-500"
                      >
                        Split
                      </button>
                    </div>
                  </div>
                  {editingPartIdx === idx && (
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Section label for step ${s.stepNumber}`}
                        value={partDraft}
                        onChange={(e) => setPartDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            updateStepPart(idx, partDraft)
                          } else if (e.key === 'Escape') {
                            setEditingPartIdx(null)
                          }
                        }}
                        placeholder="Section label (e.g. Sauce)"
                        className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-800 focus:border-accent-500 focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => updateStepPart(idx, partDraft)}
                        className="min-h-9 rounded-md bg-accent-700 px-3 py-1 text-xs font-medium text-white hover:bg-accent-800"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPartIdx(null)}
                        className="min-h-9 rounded-md px-2 py-1 text-xs text-neutral-600 hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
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

function findExistingMasterMatch(
  proposedName: string,
  master: IngredientMasterItem[],
): { item: IngredientMasterItem; kind: 'exact' | 'synonym' | 'typo' } | null {
  const match = findSimilarMasterMatch(proposedName, master)
  if (match) return match
  let best: { item: IngredientMasterItem; score: number } | null = null
  for (const m of master) {
    const { matched, score } = matchesIngredientSearch(m, proposedName)
    if (matched && score >= 80 && (!best || score > best.score)) {
      best = { item: m, score }
    }
  }
  return best ? { item: best.item, kind: 'exact' } : null
}

function IngredientRow({
  line,
  decision,
  masterIngredients,
  onDecide,
}: {
  line: ImportLine
  decision: Decision | undefined
  masterIngredients: IngredientMasterItem[]
  onDecide: (d: Decision) => void
}) {
  const needs = lineNeedsDecision(line) && decision?.kind === 'text'
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const proposedName = ingredientName(line)
  const duplicateMaster = needs ? findExistingMasterMatch(proposedName, masterIngredients) : null

  useEffect(() => {
    if (!searching || query.trim().length < 2) {
      setResults([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      searchIngredients(query.trim())
        .then((res) => {
          if (!cancelled) setResults(res)
        })
        .catch(() => {
          if (!cancelled) setResults([])
        })
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searching, query])

  return (
    <div className={`rounded-lg border p-3 ${needs ? 'border-accent-300 bg-accent-50' : 'border-neutral-200'}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-neutral-800">{line.raw}</span>
        {decision?.kind === 'linked' && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs text-neutral-600">{decision.name}</span>
            <button
              type="button"
              onClick={() => {
                setSearching(true)
                setQuery('')
              }}
              className="text-xs text-accent-800 hover:underline"
            >
              Change
            </button>
            <button
              type="button"
              onClick={() => onDecide({ kind: 'text' })}
              className="text-xs text-neutral-500 hover:underline"
            >
              Unlink
            </button>
          </div>
        )}
        {decision?.kind === 'new' && <span className="shrink-0 text-xs text-accent-700">new ingredient</span>}
      </div>

      {searching && (
        <div className="mt-2 flex flex-col gap-1.5 rounded-md border border-neutral-300 bg-neutral-0 p-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              role="combobox"
              aria-expanded={results.length > 0}
              aria-label="Search existing ingredient"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search existing ingredient…"
              autoFocus
              className="w-full rounded border border-neutral-300 px-2.5 py-1.5 text-xs text-neutral-800 placeholder:text-neutral-500 focus:border-accent-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setSearching(false)
                setQuery('')
                setResults([])
              }}
              className="shrink-0 px-2 py-1 text-xs text-neutral-600 hover:underline"
            >
              Cancel
            </button>
          </div>
          {query.trim().length >= 2 && results.length === 0 && (
            <p className="px-1 py-1 text-xs text-neutral-500">No matching ingredients found.</p>
          )}
          {results.length > 0 && (
            <div role="listbox" className="flex max-h-40 flex-col overflow-y-auto divide-y divide-neutral-100 rounded border border-neutral-200">
              {results.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  onClick={() => {
                    onDecide({ kind: 'linked', ingredientId: r.id, name: r.name })
                    setSearching(false)
                    setQuery('')
                    setResults([])
                  }}
                  className="w-full px-2.5 py-2 text-left text-xs font-medium text-neutral-800 hover:bg-accent-50 hover:text-accent-900"
                >
                  {r.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!searching && needs && (
        <div className="mt-2 flex flex-col gap-2">
          {duplicateMaster && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-accent-300 bg-neutral-0 px-2.5 py-2 text-xs text-neutral-800">
              <span>
                {duplicateMaster.kind === 'exact'
                  ? `Already in your pantry as “${duplicateMaster.item.name}”`
                  : `Similar to existing “${duplicateMaster.item.name}” — use that instead?`}
              </span>
              <button
                type="button"
                onClick={() => onDecide({ kind: 'linked', ingredientId: duplicateMaster.item.id, name: duplicateMaster.item.name })}
                className="font-semibold text-accent-800 underline hover:text-accent-700"
              >
                Use {duplicateMaster.item.name}
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => onDecide({ kind: 'new', name: proposedName, allergens: line.suggestedAllergens })}
              className="rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-3 text-xs text-neutral-700 hover:border-accent-400"
            >
              Add “{proposedName}”
            </button>
            <button
              type="button"
              onClick={() => {
                setSearching(true)
                setQuery('')
              }}
              className="rounded-md border border-neutral-300 bg-neutral-0 px-2.5 py-3 text-xs text-neutral-700 hover:border-accent-400"
            >
              Link existing ingredient…
            </button>
            <span className="text-xs text-neutral-600">or leave it as written</span>
          </div>
        </div>
      )}

      {!searching && decision?.kind === 'text' && !needs && (
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSearching(true)
              setQuery('')
            }}
            className="text-xs text-accent-800 hover:underline"
          >
            Link existing ingredient…
          </button>
        </div>
      )}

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
