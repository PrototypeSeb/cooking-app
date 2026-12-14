import { navigate } from '../router'
import { IconClose } from './BlendIcons'

/**
 * The "New…" sheet behind the tab bar's centre + button.
 *
 * WHY IT EXISTS. Before this, each of the four things below lived on the
 * screen that owned it: "pick this week's meals" was a full-width button
 * eating the middle of Home, quick-add was a round control on the grocery
 * card, marking something out of stock meant opening Pantry and finding
 * the ingredient, and adding a recipe was a control in the Recipes header.
 * Every one of them is a *create* action, and none of them was reachable
 * from wherever you happened to be standing. Collecting them behind one
 * always-present control is what let Home drop its biggest button and
 * still get faster to use.
 *
 * The entries are ordered by how often they actually happen, not by
 * importance: adding to the list is a daily thing, planning a week is a
 * Saturday thing. "Mark something out of stock" is the one genuinely new
 * capability — it marks the pantry status AND puts the item on the next
 * list in one action, which previously took two screens.
 *
 * Session 9 added a fifth entry, "Add an ingredient" — last in the list,
 * since standing up a brand-new ingredient record (store, brand, when it
 * goes on the list) happens far less often than any of the other four.
 *
 * `role="dialog"` + `aria-modal` and a labelled backdrop button: the sheet
 * is dismissible by tapping anywhere above it, and that region needs to be
 * a real control rather than a click handler on a div, or it is invisible
 * to a keyboard and to VoiceOver.
 */

export interface PlusAction {
  label: string
  hint: string
  glyph: string
  onPick: () => void
}

export function PlusMenu({
  onClose,
  onQuickAdd,
  onMarkOut,
  onNewPlan,
}: {
  onClose: () => void
  onQuickAdd: () => void
  onMarkOut: () => void
  /** Opens NewPlanPrompt rather than navigating straight to /pick — see
   * that component for why "New meal plan" now asks a question first. */
  onNewPlan: () => void
}) {
  const actions: PlusAction[] = [
    {
      label: 'Add to the grocery list',
      hint: 'Search and pop an item on',
      glyph: '+',
      onPick: onQuickAdd,
    },
    {
      label: 'Mark something out of stock',
      hint: 'Marks it out and adds it to the list',
      glyph: '○',
      onPick: onMarkOut,
    },
    {
      label: 'New meal plan',
      hint: 'Build the week from suggestions',
      glyph: '✦',
      onPick: onNewPlan,
    },
    {
      label: 'Add a recipe',
      hint: 'Paste a link or type it in',
      glyph: '✎',
      onPick: () => {
        onClose()
        navigate('/add')
      },
    },
    {
      label: 'Add an ingredient',
      hint: 'Store, brand, and when it goes on the list',
      glyph: '▢',
      onPick: () => {
        onClose()
        navigate('/ingredients/new')
      },
    },
  ]

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end bg-neutral-900/40 lg:items-center lg:justify-center lg:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="New"
    >
      {/* The backdrop is a real button, not a click handler on a div, so
          it's reachable by keyboard and announced by VoiceOver. Its label
          says "Dismiss" rather than "Close" so it doesn't collide with the
          header's × — two controls with the same accessible name in one
          dialog is ambiguous to anyone navigating by name. */}
      <button type="button" onClick={onClose} aria-label="Dismiss" className="absolute inset-0" />
      <div className="blend-rise relative z-10 flex w-full flex-col gap-2 rounded-t-[34px] bg-neutral-50 px-3 pt-4 pb-[calc(env(safe-area-inset-bottom)+30px)] lg:max-w-md lg:rounded-[30px] lg:p-4 lg:shadow-xl">
        <div className="flex items-center justify-between gap-2.5 px-1.5 pb-1">
          <h2 className="text-[22px]">New…</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700"
          >
            <IconClose />
          </button>
        </div>
        {actions.map((action, i) => (
          <button
            key={action.label}
            type="button"
            onClick={action.onPick}
            className="flex items-center gap-3 rounded-[24px] bg-neutral-0 p-3.5 text-left"
          >
            {/* Alternating terracotta/sage chips, straight from the canvas.
                Both pairings are text-on-pale (accent-800 on accent-100 =
                5.48:1, sage-900 on sage-100 = 8.9:1), so the glyphs read
                even though they're decorative next to a real label. */}
            <span
              aria-hidden
              className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[19px] ${
                i % 2 ? 'bg-sage-100 text-sage-900' : 'bg-accent-100 text-accent-800'
              }`}
            >
              {action.glyph}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-display text-[15px] font-semibold text-pretty">{action.label}</span>
              <span className="text-[11.5px] font-semibold text-neutral-600">{action.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
