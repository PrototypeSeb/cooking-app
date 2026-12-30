import { Drawer } from '@base-ui/react/drawer'
import type { GroceryItem } from '../lib/api'
import { locationTint } from '../lib/grocery-groups'
import { AnimatedNumber } from './AnimatedNumber'
import { getCategoryIcon, IconCheck, IconClose } from './BlendIcons'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

/**
 * Swipeable bottom sheet (via `@base-ui/react/drawer`) for triaging one
 * category of Grocery's "Staples you may be out of" without losing scroll
 * position in the main shopping aisles.
 */
export function StaplesDrawer({
  categoryName,
  items,
  onClose,
  onCheckOff,
  onHaveIt,
  onShowIngredient,
}: {
  categoryName: string | null
  items: GroceryItem[]
  onClose: () => void
  onCheckOff: (item: GroceryItem) => void
  onHaveIt: (item: GroceryItem) => void
  onShowIngredient: (ingredientId: number) => void
}) {
  const open = categoryName !== null
  const tint = locationTint(categoryName)
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name))

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      swipeDirection="down"
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-neutral-900/40 backdrop-blur-[1px] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <Drawer.Popup
            className="flex max-h-[85svh] w-full flex-col overflow-hidden rounded-t-[30px] bg-neutral-0 shadow-2xl shadow-neutral-900/25 outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full sm:max-w-lg sm:rounded-[30px]"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-neutral-300" />
            </div>

            <div className="flex items-center justify-between gap-3 border-b border-neutral-200 px-4 pt-2 pb-3 sm:pt-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${tint}20`, color: tint }}
                >
                  {getCategoryIcon(categoryName ?? 'Other', { size: 19, strokeWidth: 2.2 })}
                </span>
                <div className="min-w-0">
                  <Drawer.Title className="font-display truncate text-[20px] leading-tight font-bold text-neutral-900">
                    {categoryName ?? 'Staples'}
                  </Drawer.Title>
                  <p className="text-[12px] font-semibold text-neutral-600 tabular-nums">
                    <AnimatedNumber value={sorted.length} /> staple{sorted.length === 1 ? '' : 's'} to check
                  </p>
                </div>
              </div>

              <Drawer.Close
                aria-label="Close staples drawer"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-700 hover:bg-neutral-200 ${FOCUS_RING}`}
              >
                <IconClose size={18} />
              </Drawer.Close>
            </div>

            <Drawer.Content className="flex-1 overflow-y-auto px-3 py-3">
              {sorted.length === 0 ? (
                <p className="rounded-[22px] bg-neutral-50 p-5 text-center text-sm font-semibold text-neutral-700">
                  All clear in {categoryName}.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {sorted.map((item) => (
                    <li
                      key={item.id}
                      className="flex min-h-[54px] items-center gap-2 rounded-[22px] bg-neutral-50 px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => onCheckOff(item)}
                        aria-label={`Got it — ${item.name}`}
                        className={`flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full ${FOCUS_RING}`}
                      >
                        <span className="flex h-6 w-6 items-center justify-center rounded-full border-[2px] border-neutral-500 bg-neutral-0 text-transparent hover:border-sage-600">
                          <IconCheck size={14} strokeWidth={3} />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (item.ingredientId !== null) onShowIngredient(item.ingredientId)
                        }}
                        disabled={item.ingredientId === null}
                        className={`flex min-h-[44px] min-w-0 flex-1 flex-col items-start justify-center rounded-xl py-1 text-left ${FOCUS_RING}`}
                      >
                        <span className="w-full truncate text-[14.5px] leading-snug font-semibold text-neutral-900">
                          {item.name}
                        </span>
                        {item.preferredBrand && (
                          <span className="w-full truncate text-[11.5px] font-semibold text-accent-800">
                            {item.preferredBrand}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onHaveIt(item)}
                        aria-label={`Have it — ${item.name}`}
                        className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-sage-100 px-3.5 text-[12px] font-bold text-sage-900 hover:bg-sage-200 ${FOCUS_RING}`}
                      >
                        Have it
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
