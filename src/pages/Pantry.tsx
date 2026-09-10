import { useCallback, useEffect, useState } from 'react'
import {
  fetchPantry,
  OfflineError,
  submitOp,
  UnauthorizedError,
  type Pantry as PantryData,
  type PantryCategory,
  type PantryComponent,
  type PantryItem,
} from '../lib/api'
import { shortDateLabel } from '../lib/format'
import { locationTint } from '../lib/grocery-groups'
import { Link } from '../router'
import { IconArrowRight, IconCheck, IconCircle, IconSearch } from '../components/BlendIcons'
import { QuickAdd } from '../components/QuickAdd'
import { RecipeBlob } from '../components/RecipePlaceholderArt'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.6 — the pantry, as a category-by-category sweep rather than a 389-row
 * table. §4.3 is the whole argument for that shape: 308 of 389 ingredients
 * sat marked out of stock in Notion because nobody sustains a 389-row
 * manual inventory. Categories collapse by default; a whole category can be
 * swept in one action.
 *
 * `sourcing_type` and `manual_override` appear here, in an ingredient's own
 * expanded row, and nowhere else in the app — §6.6 is explicit that they
 * are "never visible during planning or shopping."
 *
 * BLEND changed two things beyond the paint:
 *
 * 1. A "Mark something out of stock" search row replaces the old
 *    display-only "probably out" panel. That panel listed what the
 *    staleness heuristic had flagged and offered no way to act on it; the
 *    search covers all 389 ingredients and does both halves of the real
 *    intent — sets the status AND puts the item on the next list (see
 *    QuickAdd's `out` mode). Flagged ingredients still carry a "probably
 *    out" marker on their own rows.
 * 2. The Settings link left this screen for Home's header, which is where
 *    a settings gear is actually looked for. Nothing else about Settings
 *    changed; the tab bar lights Home while you're in it.
 *
 * The tri-state ●◐○ control and its once-per-category column header
 * survive intact from the Phase 6 fix that introduced them — see
 * STATUS_GLYPHS below for why they exist at all.
 */

const STATUS_LABELS: Record<PantryItem['status'], string> = {
  in_stock: 'Have it',
  low: 'Running low',
  out_of_stock: 'Out',
}

/** The short forms used as column headers — the canvas's HAVE / LOW / OUT. */
const STATUS_SHORT: Record<PantryItem['status'], string> = {
  in_stock: 'HAVE',
  low: 'LOW',
  out_of_stock: 'OUT',
}

const STATUS_ORDER: PantryItem['status'][] = ['in_stock', 'low', 'out_of_stock']

/**
 * Real-use finding (Phase 6): three text pills ("Have it" / "Running low" /
 * "Out") plus the expand affordance ate nearly the whole row width,
 * truncating ingredient names to 3–4 characters — a functional failure in a
 * 389-ingredient library where near-duplicates ("Unsweetened", "Small") are
 * told apart *by* the truncated part of the name. Replaced with a fullness
 * metaphor (filled / half / empty) plus a once-per-category column header
 * so the symbols are decoded once instead of guessed at per row. The status
 * semantics, STATUS_ORDER, and the submitOp payload are all unchanged.
 */
const STATUS_GLYPHS: Record<PantryItem['status'], string> = {
  in_stock: '●',
  low: '◐',
  out_of_stock: '○',
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

function ItemRow({ item, onChanged }: { item: PantryItem; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)

  async function setStatus(status: PantryItem['status']) {
    setBusy(true)
    const ok = await submitOp('pantry.set_status', { ingredientId: item.ingredientId, status })
    setBusy(false)
    if (ok) onChanged()
  }

  async function toggleOverride() {
    setBusy(true)
    const ok = await submitOp('pantry.set_status', {
      ingredientId: item.ingredientId,
      status: item.status,
      manualOverride: !item.manualOverride,
    })
    setBusy(false)
    if (ok) onChanged()
  }

  // Store + probably-out flag only. Usage frequency used to ride along here
  // too, but the user does not want "how often we use it" shown on this
  // screen — dropped along with the expanded-detail line below.
  const meta = [item.defaultStore, item.probablyOut ? 'probably out' : null]
    .filter(Boolean)
    .join(' · ')
    .toUpperCase()

  return (
    <li className={`flex flex-col rounded-[22px] bg-neutral-50 py-2 pr-2 pl-3.5 ${busy ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className={`flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-xl py-1 text-left hover:bg-neutral-100 ${FOCUS_RING}`}
        >
          <span className="w-full truncate text-[14.5px] leading-[1.3] font-semibold">{item.name}</span>
          {meta && <span className="text-[10.5px] font-bold tracking-[0.05em] text-neutral-600">{meta}</span>}
        </button>
        <div className="flex shrink-0 gap-1.5">
          {/* Symbol-only tri-state control. The 44x44 button box IS the
              touch target (still the screen's most-repeated interaction,
              three controls x every row) — real box-model sizing, not a
              pill stretched by text, so it stays constant regardless of
              label length and never overlaps its neighbours.
              Selected state is never color-only: active also gets bold
              weight and a one-shot pop, so it reads in grayscale and in
              glare. Contrast, measured: white on sage-600 (#7a8a5e) is
              3.73:1 for a glyph, over WCAG's 3:1 graphical floor; inactive
              neutral-700 on neutral-0 is 6.52:1. */}
          {STATUS_ORDER.map((status) => {
            const active = item.status === status
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatus(status)}
                aria-pressed={active}
                aria-label={`${STATUS_LABELS[status]} — ${item.name}`}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[15px] ${FOCUS_RING} ${
                  active
                    ? 'blend-pop bg-sage-600 font-bold text-white hover:bg-sage-700'
                    : 'border-[1.5px] border-neutral-400 bg-neutral-0 text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                <span aria-hidden>{STATUS_GLYPHS[status]}</span>
              </button>
            )
          })}
        </div>
      </div>

      {expanded && (
        <div className="mb-1 flex flex-col gap-1 rounded-[18px] bg-neutral-100 px-3 py-2.5 text-[12.5px] font-semibold text-neutral-700">
          {/* The collapsed row truncates long names (space-constrained next
              to three status controls) — restated in full here so a variant
              name ("Unsweetened", "Small") is never permanently lost in a
              389-ingredient library where that's exactly how near-duplicates
              are told apart. */}
          <p className="font-bold text-neutral-900">{item.name}</p>
          {item.defaultStore && <p>Usually from {item.defaultStore}</p>}
          {item.lastPurchasedAt && <p>Last bought {shortDateLabel(item.lastPurchasedAt)}</p>}
          <label className="mt-1 flex items-center gap-2">
            <input type="checkbox" checked={item.manualOverride} onChange={toggleOverride} className="h-4 w-4 accent-accent-700" />
            Always put on the list
          </label>
          {/* Session 9: the one thing this expanded row could never do —
              Pantry had no path at all to store/aisle/brand/restocking
              editing (IngredientDetailModal, which owns that, is only ever
              mounted from Grocery and RecipeDetail). Routes to the same
              dedicated editor the + menu's "Add an ingredient" creates
              ingredients with. */}
          <Link
            to={`/ingredients/${item.ingredientId}/edit`}
            className="mt-1 self-start text-[12.5px] font-bold text-accent-800 hover:underline"
          >
            Edit ingredient
          </Link>
        </div>
      )}
    </li>
  )
}

/**
 * Session 9 — Fridge & Freezer's own stock control. Before this, a
 * component recipe's row was ENTIRELY a `<Link>` to the recipe: there was
 * no way to mark barbacoa (or any other made-ahead component) used up
 * without leaving Pantry, and `component_stock.in_stock` had exactly one
 * writer in the whole app (`plan.set_status` with status 'cooked' — see
 * `component.set_stock`'s own comment in lib/api.ts). This is the second
 * writer, and the first one reachable by hand.
 *
 * Binary, not tri-state — a component is either made and in the fridge/
 * freezer or it isn't; there's no "running low" for a whole batch of
 * barbacoa. Deliberately mirrors ItemRow's ●○ buttons above (same 44x44
 * box, same sage-fill-vs-outline treatment, same STATUS_GLYPHS glyphs for
 * in_stock/out_of_stock) rather than inventing a second visual language for
 * "stocked" on the same screen.
 *
 * A sibling of the title `<Link>`, never nested inside it — nesting
 * interactive elements is invalid HTML and made controls unreachable on
 * some mobile browsers (the exact bug that pulled `WhyPanel` out of its
 * parent button; see CLAUDE.md's 2026-08-19 fix-pass entry).
 */
function ComponentStockButton({ component, onChanged }: { component: PantryComponent; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)

  async function setStock(inStock: boolean) {
    if (inStock === component.inStock) return
    setBusy(true)
    const ok = await submitOp('component.set_stock', { recipeId: component.recipeId, inStock })
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <div className={`flex shrink-0 gap-1.5 ${busy ? 'opacity-60' : ''}`}>
      {([true, false] as const).map((inStock) => {
        const active = component.inStock === inStock
        return (
          <button
            key={String(inStock)}
            type="button"
            onClick={() => setStock(inStock)}
            disabled={busy}
            aria-pressed={active}
            aria-label={`${inStock ? 'In stock' : 'Used up'} — ${component.title}`}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[15px] ${FOCUS_RING} ${
              active
                ? 'blend-pop bg-sage-600 font-bold text-white hover:bg-sage-700'
                : 'border-[1.5px] border-neutral-400 bg-neutral-0 text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            <span aria-hidden>{inStock ? STATUS_GLYPHS.in_stock : STATUS_GLYPHS.out_of_stock}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * The user's own fix for the space problem: "basic symbols above the
 * rightmost columns" — decode the three glyph columns once per category
 * instead of per row. Mirrors ItemRow's layout (a flexible spacer where the
 * name sits, then a fixed 44px-per-column group with the same 6px gap) so
 * the header cells land visually centred over the buttons below.
 */
function StatusColumnHeaders() {
  return (
    <div className="flex items-center justify-end gap-1.5 pr-2">
      {STATUS_ORDER.map((status) => (
        <span key={status} className="w-11 shrink-0 text-center text-[9.5px] font-extrabold tracking-[0.07em] text-neutral-600">
          {STATUS_SHORT[status]}
        </span>
      ))}
    </div>
  )
}

function CategoryBlock({ category, onChanged, onSwept }: { category: PantryCategory; onChanged: () => void; onSwept: (msg: string) => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // "Mark all out" can silently zero out coverage for an entire category
  // (Vegetable alone is 76 items) in one tap — this is a confirm step, not
  // a second queued write, so the sweep is still the single op §6.6 wants.
  const [confirmingSweepOut, setConfirmingSweepOut] = useState(false)

  /** §6.6's "one-tap sweep": one op with one op_id, not N queued writes. */
  async function sweep(status: PantryItem['status']) {
    setBusy(true)
    setConfirmingSweepOut(false)
    const ok = await submitOp('pantry.bulk_set_status', {
      ingredientIds: category.items.map((i) => i.ingredientId),
      status,
    })
    setBusy(false)
    if (ok) {
      onSwept(`${category.name} — all marked ${status === 'in_stock' ? 'have' : 'out'}`)
      onChanged()
    }
  }

  return (
    <section className={`flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8 ${busy ? 'opacity-60' : ''}`}>
      {/* Real-device finding: the name and the counts used to share one flex
          row (name on the left, counts on the right). Real category names
          are up to 20 characters and some ("Spices/Seasoning",
          "Sweeteners/Leaveners", "Legume") have no space to break on — the
          canvas's own demo categories are all short single words and never
          exposed this. With no break opportunity, `min-w-0` lets the row
          shrink until the unbreakable name overflows its box and paints
          over the counts. Stacking name-then-counts in a column makes the
          collision structurally impossible instead of merely unlikely at
          today's vocabulary; `[overflow-wrap:anywhere]` on the name is a
          second line of defence for a future name with no break point at
          all. Don't re-flatten this back to one row. */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2.5 px-4 py-4 text-left hover:bg-neutral-50 ${FOCUS_RING}`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: locationTint(category.name) }} />
            <h2 className="min-w-0 text-[18px] [overflow-wrap:anywhere]">{category.name}</h2>
          </span>
          {/* pl-[23px] lines the counts up under the name: 13px dot +
              10px gap (gap-2.5 in this project's Tailwind scale). */}
          <span className="pl-[23px] text-[11.5px] font-bold text-neutral-600">
            {category.inStock} have · {category.low} low · {category.outOfStock} out
          </span>
        </span>
        <span aria-hidden className="shrink-0 text-[17px] text-neutral-700">
          {open ? '−' : '+'}
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-2 px-3 pb-3.5">
          {confirmingSweepOut ? (
            <div className="flex flex-col gap-2 rounded-[22px] bg-accent-100 p-3.5 text-xs font-semibold text-accent-900">
              <p>
                Mark all {category.items.length} items in {category.name} as out? Anything actually in stock will need re-marking one at a
                time.
              </p>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingSweepOut(false)}
                  className="inline-flex min-h-11 items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => sweep('out_of_stock')}
                  className="inline-flex min-h-11 items-center rounded-full bg-accent-700 px-3.5 text-xs font-bold text-white hover:bg-accent-800"
                >
                  Mark all out
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2 px-0.5">
              <button
                type="button"
                onClick={() => sweep('in_stock')}
                className={`flex min-h-11 items-center gap-1.5 rounded-full bg-sage-100 px-3.5 text-xs font-bold text-sage-900 hover:bg-sage-200 ${FOCUS_RING}`}
              >
                <IconCheck size={13} strokeWidth={3.4} />
                Mark all HAVE
              </button>
              {/* Terracotta, not sage like its sibling: this direction
                  removes coverage rather than adding it, and shouldn't be
                  visually interchangeable with the safe one. Requires the
                  confirm step above rather than firing immediately. */}
              <button
                type="button"
                onClick={() => setConfirmingSweepOut(true)}
                className={`flex min-h-11 items-center gap-1.5 rounded-full bg-accent-100 px-3.5 text-xs font-bold text-accent-800 hover:bg-accent-200 ${FOCUS_RING}`}
              >
                <IconCircle size={13} />
                Mark all OUT
              </button>
            </div>
          )}
          <StatusColumnHeaders />
          {/* Two columns at `lg:` — a dense 389-ingredient library reads as
              a single very wide, mostly-empty row otherwise once the page
              widens past a phone. `StatusColumnHeaders` stays a single row
              above both columns since it's a once-per-category legend, not
              per-row content. */}
          <ul className="flex flex-col gap-2 lg:grid lg:grid-cols-2 lg:gap-2">
            {category.items.map((item) => (
              <ItemRow key={item.ingredientId} item={item} onChanged={onChanged} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function Pantry({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [pantry, setPantry] = useState<PantryData | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState(false)
  const [markOutOpen, setMarkOutOpen] = useState(false)
  const { message, flash } = useToast()

  const load = useCallback(() => {
    setOffline(false)
    setError(false)
    fetchPantry()
      .then(setPantry)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError(true)
      })
  }, [onUnauthorized])

  useEffect(load, [load])

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-28 text-center sm:px-6 lg:max-w-5xl lg:pt-8 lg:pb-10">
        <p className="text-sm font-semibold text-neutral-700">The pantry needs a connection.</p>
        <p className="mt-2 text-sm font-semibold text-neutral-600">Your grocery list still works offline.</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="text-sm font-semibold text-neutral-700">Couldn't load the pantry.</p>
        <button type="button" onClick={load} className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300">
          Reload
        </button>
      </div>
    )
  }
  if (pantry === undefined) {
    return <p className="p-8 text-center text-sm font-semibold text-neutral-600">Loading…</p>
  }

  const stockedComponents = pantry.components.filter((c) => c.inStock)
  const expiredComponents = pantry.components.filter((c) => c.expired)
  const totalItems = pantry.categories.reduce((n, c) => n + c.items.length, 0)
  const summary = `${totalItems} ingredients · ${pantry.overdue.length} probably out`

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-5xl lg:pt-8 lg:pb-10">
      <div>
        <h1 className="text-[27px] leading-[1.05]">Pantry</h1>
        <p className="mt-1 text-[13px] font-semibold text-neutral-700">{summary}</p>
      </div>

      {/* Search, not a chip list.
          Blend draft 2 put the "probably out" ingredients here as tappable
          chips. That reads well with three of them and falls apart with
          twelve — and it only ever covered the ingredients the *staleness
          heuristic* had flagged, which is a small and often wrong subset of
          "things we just ran out of". A search box covers all 389, and the
          sheet it opens does both halves of what the user means (marks it
          out AND adds it to the next list — see QuickAdd's `out` mode).
          The flagged ingredients haven't gone anywhere: each one still
          carries a "probably out" marker on its own row below. */}
      <button
        type="button"
        onClick={() => setMarkOutOpen(true)}
        className={`flex items-center justify-between gap-2.5 rounded-full bg-neutral-0 py-3.5 pr-4 pl-4 text-left shadow-sm shadow-neutral-900/8 hover:bg-neutral-50 ${FOCUS_RING}`}
      >
        <span className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-accent-100 text-accent-800">
            <IconSearch size={17} />
          </span>
          <span className="font-display min-w-0 text-[15px] font-semibold text-pretty">Mark something out of stock</span>
        </span>
        <span aria-hidden className="shrink-0 text-neutral-600">
          <IconArrowRight size={17} />
        </span>
      </button>

      {(stockedComponents.length > 0 || expiredComponents.length > 0) && (
        <section className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 p-4 shadow-sm shadow-neutral-900/8">
          <h2 className="text-[18px]">Fridge &amp; freezer</h2>
          {stockedComponents.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {stockedComponents.map((c) => (
                <li key={c.recipeId} className="flex items-center gap-1.5 rounded-[22px] bg-neutral-50 py-2 pr-2 pl-2.5">
                  {/* Title stays a Link to the recipe — that behaviour was
                      never the bug, only its exclusivity was. The stock
                      control is a sibling, not nested inside it. */}
                  <Link
                    to={`/recipes/${c.slug}`}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-1 hover:bg-neutral-100"
                  >
                    <RecipeBlob title={c.title} size={38} />
                    <span className="min-w-0 flex-1 text-[14px] leading-[1.3] font-semibold text-pretty">{c.title}</span>
                    {c.expiresAt && <span className="shrink-0 text-[11px] font-semibold text-neutral-600">keeps to {shortDateLabel(c.expiresAt)}</span>}
                  </Link>
                  <ComponentStockButton component={c} onChanged={load} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] font-semibold text-neutral-600">Nothing made right now.</p>
          )}
          {/* §6.6: "component expires → auto out_of_stock, surfaced in the
              freezer strip." Shown rather than silently vanishing, so it's
              obvious why something left the list. */}
          {expiredComponents.length > 0 && (
            <p className="text-[12px] font-semibold text-neutral-600">Expired: {expiredComponents.map((c) => c.title).join(', ')}</p>
          )}
        </section>
      )}

      {pantry.categories.map((category) => (
        <CategoryBlock key={category.name} category={category} onChanged={load} onSwept={flash} />
      ))}

      {markOutOpen && (
        <QuickAdd
          mode="out"
          onClose={() => setMarkOutOpen(false)}
          onAdded={(msg) => {
            setMarkOutOpen(false)
            flash(msg)
            // The pantry is not cached (§8.4 excludes it), so unlike the
            // grocery screens nothing pushes the new status back here —
            // refetch so the row the user just changed is actually right.
            load()
          }}
        />
      )}
      <Toast message={message} />
    </div>
  )
}
