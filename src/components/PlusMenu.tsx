import { Drawer } from '@base-ui/react/drawer'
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
 * Built on `@base-ui/react/drawer` for swipe-to-dismiss, focus trapping,
 * scroll locking, and Escape handling.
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
    <Drawer.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      swipeDirection="down"
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-neutral-900/40 backdrop-blur-[1px] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center lg:items-center lg:p-6">
          <Drawer.Popup
            aria-label="New"
            className="flex w-full flex-col gap-2 rounded-t-[30px] bg-neutral-50 px-3 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+24px)] shadow-2xl shadow-neutral-900/25 outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full lg:max-w-md lg:rounded-[30px] lg:p-4 lg:shadow-xl"
          >
            <div className="flex justify-center pb-1 lg:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between gap-2.5 px-1.5 pb-1">
              <Drawer.Title className="font-display text-[22px] font-bold">New…</Drawer.Title>
              <Drawer.Close
                aria-label="Close"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300"
              >
                <IconClose />
              </Drawer.Close>
            </div>
            {actions.map((action, i) => (
              <button
                key={action.label}
                type="button"
                onClick={action.onPick}
                className="flex items-center gap-3 rounded-[24px] bg-neutral-0 p-3.5 text-left hover:bg-neutral-100/70"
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
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
