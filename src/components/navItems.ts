/**
 * The shared nav model behind both `TabBar` (phone, `<lg`) and
 * `DesktopNav` (rail, `>=lg`). Extracted so the two surfaces can never
 * disagree about which tab is lit — they both import `TABS` and
 * `activeTab` from here rather than each carrying its own copy.
 */
import type { ComponentType } from 'react'
import type { Route } from '../router'
import { IconBook, IconCart, IconHome, IconPantry } from './BlendIcons'

export type IconComponent = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>

export const TABS: Array<{ route: Route['name']; path: string; label: string; Icon: IconComponent }> = [
  { route: 'home', path: '/home', label: 'Home', Icon: IconHome },
  { route: 'grocery', path: '/grocery', label: 'Grocery', Icon: IconCart },
  { route: 'library', path: '/recipes', label: 'Recipes', Icon: IconBook },
  { route: 'pantry', path: '/pantry', label: 'Pantry', Icon: IconPantry },
]

/** Which tab lights up for routes that aren't themselves tabs. Recipe
 * detail and the add-recipe flow belong to the library; the pool, the pick
 * flow, settings and the cleanup queue all hang off Home. Session 9: the
 * ingredient editor lights Pantry — it's where ingredient records live and
 * where its own edit affordance is reached from, even though it's also
 * reachable (for creation) from the + menu on every other screen. */
export function activeTab(current: Route['name']): Route['name'] {
  if (current === 'detail' || current === 'edit' || current === 'add') return 'library'
  if (current === 'plan' || current === 'pick' || current === 'settings' || current === 'cleanup' || current === 'gaps') return 'home'
  // The staples pass is pantry work — it writes pantry_state and nothing
  // else — so it lights Pantry rather than Home like its Settings sibling.
  if (current === 'ingredientNew' || current === 'ingredientEdit' || current === 'staples') return 'pantry'
  return current
}
