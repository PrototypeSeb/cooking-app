/**
 * TEMPORARY verification harness — not part of the app, not imported by
 * anything the build ships, and safe to delete.
 *
 * Why it exists: Phases 6, 7 and 8 each shipped test-verified but never
 * eye-verified (docs/PROGRESS.md says so three times), because the real app
 * is passcode-gated and the local-dev auth bypass is correctly blocked.
 * This mounts the real `App` against a stubbed `fetch`, so every redesigned
 * screen renders with realistic data and no credentials are involved.
 *
 * It stubs the network only. Every component, route, and style below it is
 * the real one.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

const RECIPES = [
  { id: 1, slug: 'coconut-chicken-curry', title: 'Coconut Chicken Curry with Green Beans', mealType: 'Dinner', cuisine: 'Thai', cookTimeMinutes: 45 },
  { id: 2, slug: 'gochujang-salmon', title: 'Sheet-Pan Gochujang Salmon with Broccolini', mealType: 'Dinner', cuisine: 'Korean', cookTimeMinutes: 30 },
  { id: 3, slug: 'barbacoa-tacos', title: "Maizah's Slow-Cooked Beef Barbacoa Tacos", mealType: 'Dinner', cuisine: 'Mexican', cookTimeMinutes: 240 },
  { id: 4, slug: 'miso-butter-udon', title: 'Weeknight Miso Butter Udon with Soft Egg', mealType: 'Dinner', cuisine: 'Japanese', cookTimeMinutes: 20 },
  { id: 5, slug: 'charred-cabbage', title: 'Charred Cabbage with Brown Butter Breadcrumbs', mealType: 'Side', cuisine: 'British', cookTimeMinutes: 35 },
  { id: 6, slug: 'lemon-orzo-soup', title: 'Lemon Chicken Orzo Soup with Dill', mealType: 'Lunch', cuisine: 'Greek', cookTimeMinutes: 40 },
  { id: 7, slug: 'crispy-rice-salad', title: 'Crispy Rice Salad with Herbs and Peanuts', mealType: 'Lunch', cuisine: 'Thai', cookTimeMinutes: 30 },
  { id: 8, slug: 'black-bean-chili', title: 'Smoky Black Bean and Sweet Potato Chili', mealType: 'Batch prep', cuisine: 'Tex-Mex', cookTimeMinutes: 55 },
  { id: 9, slug: 'short-ribs', title: 'Gochujang Braised Short Ribs with Scallions', mealType: 'Dinner', cuisine: 'Korean', cookTimeMinutes: 180 },
  { id: 10, slug: 'green-curry-meatballs', title: 'Green Curry Meatballs with Thai Basil', mealType: 'Dinner', cuisine: 'Thai', cookTimeMinutes: 40 },
  { id: 11, slug: 'shakshuka', title: 'Shakshuka with Feta and Toasted Pita', mealType: 'Breakfast', cuisine: 'Levantine', cookTimeMinutes: 25 },
  { id: 12, slug: 'sesame-noodles', title: 'Cold Sesame Noodles with Cucumber Ribbons', mealType: 'Lunch', cuisine: 'Chinese', cookTimeMinutes: 15 },
]

const recipeSummary = (r: (typeof RECIPES)[number], i: number) => ({
  ...r,
  prepTimeMinutes: 10,
  servings: 2,
  attributes: i % 3 === 0 ? ['Fast'] : [],
  equipment: ['Dutch oven'],
  origin: 'Notion',
  recipeVerified: i % 4 !== 0,
  isComponent: false,
  createdAt: '2026-07-01',
  timesCooked: i,
  hasRecipe: i % 5 !== 0,
  heroImageKey: null,
  ingredientSearchBlob: r.title.toLowerCase(),
})

const PLAN = {
  planId: 1,
  startDate: '2026-08-17',
  entries: [1, 2, 3, 4, 6, 8].map((id, i) => {
    const r = RECIPES.find((x) => x.id === id)!
    return {
      id: i + 1,
      recipeId: r.id,
      recipeSlug: r.slug,
      recipeTitle: r.title,
      heroImageKey: null,
      mealType: r.mealType,
      cuisine: r.cuisine,
      cookTimeMinutes: r.cookTimeMinutes,
      isComponent: false,
      assignedDate: null,
      slot: r.mealType === 'Lunch' ? 'lunch' : r.mealType === 'Batch prep' ? 'batch_prep' : 'dinner',
      status: i === 5 ? 'cooked' : 'planned',
      autoAdded: false,
      warnings: i === 2 ? ['solo_lunch_only'] : [],
    }
  }),
  freezer: [
    { recipeId: 14, slug: 'chicken-stock', title: 'Batch Chicken Stock (Frozen Quarts)', expiresAt: '2026-09-02', heroImageKey: null },
    { recipeId: 15, slug: 'ginger-scallion', title: 'Ginger Scallion Sauce', expiresAt: '2026-08-24', heroImageKey: null },
    { recipeId: 16, slug: 'pickled-onions', title: 'Pickled Red Onions', expiresAt: '2026-09-12', heroImageKey: null },
    { recipeId: 17, slug: 'barbacoa-portions', title: 'Slow-Cooked Barbacoa, 2 portions', expiresAt: '2026-08-20', heroImageKey: null },
  ],
}

const ITEMS = [
  ['Broccolini, trimmed', 2, 'bunches', 'Food Lion', 'Produce', 'needed'],
  ['Cilantro, large bunch with stems', 1, 'bunch', 'Food Lion', 'Produce', 'needed'],
  ['Scallions', 2, 'bunches', 'Food Lion', 'Produce', 'bought'],
  ['Sweet Potatoes (Garnet)', 3, 'lb', 'Food Lion', 'Produce', 'needed'],
  ['Unsweetened Full-Fat Greek Yogurt', 32, 'oz', 'Food Lion', 'Dairy', 'needed'],
  ['Salted Cultured Butter', 8, 'oz', 'Food Lion', 'Dairy', 'bought'],
  ['Boneless Skinless Chicken Thighs', 2, 'lb', 'Food Lion', 'Meat', 'needed'],
  ['Beef Chuck Roast for Barbacoa', 3, 'lb', 'Food Lion', 'Meat', 'needed'],
  ['Gochujang (Sunchang, mild)', 1, null, 'GMart', 'Middle Aisles', 'needed'],
  ['Unsweetened Coconut Milk', 2, 'cans', 'GMart', 'Middle Aisles', 'needed'],
  ['Toasted Sesame Oil', null, null, 'GMart', 'Middle Aisles', 'needed'],
  ['Udon Noodles, frozen', 4, 'packs', 'GMart', 'Frozen', 'skipped'],
  // Two same-name lines — the `clusterByName` case. Different units, so
  // §5.3 forbids merging them, and since draft 3 moved the meal onto the
  // row's subhead the AMOUNT is the only thing keeping the two apart (see
  // Grocery.tsx's `hideName`). Worth having on screen in the harness.
  ['Ginger', 1, 'tsp', 'Food Lion', 'Produce', 'needed'],
  ['Ginger', 2, 'tbsp', 'Food Lion', 'Produce', 'needed'],
] as const

// Ingredients that more than one planned meal needs at once. One source
// per item — which is all this harness had — never exercises the row's
// "two titles, then +N more" truncation, so two items get three sources.
const MULTI_SOURCE = new Set(['Scallions', 'Boneless Skinless Chicken Thighs'])

const GROCERY = {
  listId: 1,
  planId: 1,
  completedAt: null,
  items: ITEMS.map(([name, amountTotal, unit, store, aisle, status], i) => ({
    id: i + 1,
    ingredientId: 100 + i,
    name,
    amountTotal,
    unit,
    source: 'from_meal',
    store,
    aisle,
    isSpecialtyStore: store === 'GMart',
    status,
    skipReason: status === 'skipped' ? 'have_it' : null,
    substitutedIngredientName: null,
    pantryStatus: null,
    sources: Array.from({ length: MULTI_SOURCE.has(name) ? 3 : 1 }, (_, k) => {
      const r = RECIPES[(i + k) % RECIPES.length]
      return { recipeId: r.id, recipeTitle: r.title, recipeSlug: r.slug, amount: amountTotal, unit, assignedDate: null }
    }),
  })),
  staples: [
    {
      id: 90,
      ingredientId: 190,
      name: 'Jasmine Rice',
      amountTotal: 25,
      unit: 'lb bag',
      source: 'staple',
      store: "Sam's Club",
      aisle: 'Middle Aisles',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      pantryStatus: 'low',
      sources: [],
    },
  ],
}

const pantryItem = (name: string, status: string, store: string, freq: string, probablyOut = false) => ({
  ingredientId: Math.floor(Math.random() * 100000),
  name,
  status,
  lastPurchasedAt: '2026-07-28T00:00:00Z',
  lastAuditedAt: null,
  manualOverride: false,
  sourcingType: 'Grocery',
  usageFrequency: freq,
  defaultStore: store,
  probablyOut,
})

const PANTRY = {
  categories: [
    {
      name: 'Produce',
      inStock: 1,
      low: 1,
      outOfStock: 2,
      probablyOut: 1,
      items: [
        pantryItem('Bell Pepper, Red (Large)', 'in_stock', 'Food Lion', 'Weekly'),
        pantryItem('Broccolini (not Broccoli Rabe)', 'out_of_stock', 'Food Lion', 'Weekly'),
        pantryItem('Scallions', 'low', 'Food Lion', 'Weekly', true),
        pantryItem('Sweet Potatoes (Garnet)', 'out_of_stock', 'Food Lion', 'Monthly'),
      ],
    },
    {
      name: 'Middle Aisles',
      inStock: 1,
      low: 1,
      outOfStock: 2,
      probablyOut: 0,
      items: [
        pantryItem('Unsweetened Coconut Milk', 'out_of_stock', 'GMart', 'Weekly'),
        pantryItem('Gochujang (Sunchang, mild)', 'low', 'GMart', 'Monthly'),
        pantryItem('Toasted Sesame Oil', 'out_of_stock', 'GMart', 'Weekly'),
        pantryItem('Jasmine Rice', 'in_stock', "Sam's Club", 'Weekly'),
      ],
    },
    {
      name: 'Dairy',
      inStock: 1,
      low: 1,
      outOfStock: 0,
      probablyOut: 0,
      items: [pantryItem('Unsweetened Full-Fat Greek Yogurt', 'in_stock', 'Food Lion', 'Weekly'), pantryItem('Salted Cultured Butter', 'low', 'Food Lion', 'Weekly')],
    },
  ],
  overdue: [
    { ingredientId: 501, name: 'Toasted Sesame Oil', daysSincePurchase: 40, expectedWithinDays: 14 },
    { ingredientId: 502, name: 'Gochujang (Sunchang, mild)', daysSincePurchase: 62, expectedWithinDays: 30 },
    { ingredientId: 503, name: 'Unsweetened Coconut Milk', daysSincePurchase: 30, expectedWithinDays: 14 },
  ],
  components: [
    { recipeId: 14, slug: 'chicken-stock', title: 'Batch Chicken Stock (Frozen Quarts)', inStock: true, expired: false, madeAt: '2026-08-01', expiresAt: '2026-09-02', keepsDays: 30 },
    { recipeId: 15, slug: 'ginger-scallion', title: 'Ginger Scallion Sauce', inStock: true, expired: false, madeAt: '2026-08-10', expiresAt: '2026-08-24', keepsDays: 14 },
  ],
  settings: {},
}

const pickCard = (r: (typeof RECIPES)[number], i: number) => ({
  slot: r.mealType === 'Lunch' ? 'lunch' : r.mealType === 'Batch prep' ? 'batch_prep' : 'dinner',
  recipeId: r.id,
  slug: r.slug,
  title: r.title,
  heroImageKey: null,
  mealType: r.mealType,
  cuisine: r.cuisine,
  cookTimeMinutes: r.cookTimeMinutes,
  effort: r.cookTimeMinutes > 120 ? 'project' : r.cookTimeMinutes <= 30 ? 'low' : 'medium',
  locked: false,
  reasons: i % 2 === 0 ? ['useUp', 'staleness'] : ['cuisine'],
  missingComponents: i === 3 ? [14] : [],
})

const ROUTES: Array<[RegExp, unknown]> = [
  [/\/api\/session$/, { authenticated: true }],
  [/\/api\/plan$/, PLAN],
  [/\/api\/grocery-list$/, GROCERY],
  [/\/api\/pantry$/, PANTRY],
  [/\/api\/recipes$/, RECIPES.map(recipeSummary)],
  [
    /\/api\/pick\/options$/,
    {
      cuisines: ['Thai', 'Korean', 'Japanese', 'Mexican', 'Greek', 'Chinese'].map((name, i) => ({ name, count: 12 - i })),
      equipment: [{ name: 'Dutch oven', count: 20 }, { name: 'Sheet pan', count: 15 }],
      effortCounts: { low: 40, medium: 120, project: 6 },
    },
  ],
  [/\/api\/pick$/, { planId: 1, seed: 1, cards: RECIPES.slice(0, 6).map(pickCard), shortfalls: [], breakfasts: [{ recipeId: 11, slug: 'shakshuka', title: 'Shakshuka with Feta and Toasted Pita', heroImageKey: null, cookTimeMinutes: 25 }], nudge: null }],
  [/\/api\/ingredients\?/, [{ id: 900, name: 'Fresh Ginger, hand-sized piece', defaultStore: 'Food Lion', groceryLocation: ['Produce'], neverPurchase: false }]],
  // `/api/ops` is handled specially below — it has to echo the posted
  // opIds back in the `{ results: [{ opId, applied }] }` shape the write
  // queue actually parses.
  // `rotation` and the cleanup totals are not optional to the component
  // that reads them — Settings maps straight over both, so a stub missing
  // a key crashes the screen into the ErrorBoundary and reads exactly like
  // an app bug. Same trap as the recipe-detail route noted below.
  [/\/api\/settings$/, { settings: {}, rotation: [] }],
  [/\/api\/cleanup\/unmatched$/, { totals: { groups: 0, lines: 0, suggested: 0, undecided: 0 }, groups: [] }],
]

const originalFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

  if (url.includes('/api/ops')) {
    const posted = JSON.parse(String(init?.body ?? '{"ops":[]}')) as { ops: Array<{ opId: string }> }
    return new Response(JSON.stringify({ results: posted.ops.map((o) => ({ opId: o.opId, applied: true })) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  for (const [pattern, body] of ROUTES) {
    if (pattern.test(url)) {
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
  }
  // Recipe detail, matched AFTER the exact routes above so `/api/recipes`
  // (the library list) still wins. `warmPlanRelatedCache` fetches one of
  // these per planned entry in the background and writes the result into
  // an IndexedDB store keyed on `slug` — so a stub returning `{}` here
  // produces a stream of DataErrors rather than nothing at all. It has to
  // be a real, slug-bearing shape.
  const detailMatch = url.match(/\/api\/recipes\/([^/?]+)$/)
  if (detailMatch) {
    const slug = decodeURIComponent(detailMatch[1])
    const base = RECIPES.find((r) => r.slug === slug) ?? RECIPES[0]
    return new Response(
      JSON.stringify({
        ...recipeSummary(base, 0),
        slug,
        notes: null,
        sourceCitation: null,
        sourceUrl: null,
        ingredients: [],
        steps: [],
        components: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  if (url.includes('/api/')) return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })
  return originalFetch(input as RequestInfo, init)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
