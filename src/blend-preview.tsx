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
  // Session 11: what the pool already requires, surfaced in the planner's
  // Batch prep section. One already planned and one not, so both states
  // are eye-verifiable.
  requiredComponents: [
    {
      recipeId: 204,
      slug: 'shawarma-chicken',
      title: 'Shawarma-Spiced Chicken (Marinated Freezer Bags)',
      keepsDays: null,
      heroImageKey: null,
      forMeals: ['Blackstone Chicken Shawarma Plate'],
      alreadyPlanned: false,
    },
    {
      recipeId: 209,
      slug: 'tzatziki',
      title: 'Tzatziki (Fridge Batch)',
      keepsDays: 7,
      heroImageKey: null,
      forMeals: ['Blackstone Chicken Shawarma Plate', 'Chicken Souvlaki Plate'],
      alreadyPlanned: true,
    },
  ],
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
  // Unified single-line rows (Phase 1: 1 ingredient = 1 row)
  ['Bell Pepper', 1, null, 'Food Lion', 'Produce', 'needed'],
  ['Ginger', 1, 'knob', 'Food Lion', 'Produce', 'needed'],
  ['Garlic', 5, 'clove', 'Food Lion', 'Produce', 'needed'],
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
    ingredientId: name === 'Bell Pepper' ? 369 : 100 + i,
    name,
    amountTotal,
    unit,
    quantities:
      name === 'Bell Pepper'
        ? [{ amount: 1, unit: null }, { amount: null, unit: null }]
        : name === 'Garlic'
          ? [{ amount: 5, unit: 'clove' }, { amount: 1, unit: 'tbsp' }]
          : name === 'Ginger'
            ? [{ amount: 1, unit: 'knob' }, { amount: 2, unit: 'tbsp' }]
            : amountTotal !== null || unit !== null
              ? [{ amount: amountTotal, unit }]
              : [],
    source: 'from_meal',
    store,
    aisle,
    isSpecialtyStore: store === 'GMart',
    status,
    skipReason: status === 'skipped' ? 'have_it' : null,
    substitutedIngredientName: null,
    pantryStatus: null,
    sources:
      name === 'Bell Pepper'
        ? [
            { recipeId: 101, recipeTitle: 'White Bean Chicken Chili', recipeSlug: 'white-bean-chicken-chili', amount: 1, unit: null, assignedDate: null },
            { recipeId: 102, recipeTitle: 'Chicken Quesadillas', recipeSlug: 'chicken-quesadillas', amount: null, unit: null, assignedDate: null },
            { recipeId: 103, recipeTitle: 'Sweet & Sour Chicken', recipeSlug: 'sweet-and-sour-chicken', amount: null, unit: null, assignedDate: null },
          ]
        : name === 'Garlic'
          ? [
              { recipeId: 2, recipeTitle: 'Sheet-Pan Gochujang Salmon with Broccolini', recipeSlug: 'gochujang-salmon', amount: 5, unit: 'clove', assignedDate: null },
              { recipeId: 4, recipeTitle: 'Weeknight Miso Butter Udon with Soft Egg', recipeSlug: 'miso-butter-udon', amount: 1, unit: 'tbsp', assignedDate: null },
            ]
          : name === 'Ginger'
            ? [
                { recipeId: 1, recipeTitle: 'Coconut Chicken Curry with Green Beans', recipeSlug: 'coconut-chicken-curry', amount: 1, unit: 'knob', assignedDate: null },
                { recipeId: 2, recipeTitle: 'Sheet-Pan Gochujang Salmon with Broccolini', recipeSlug: 'gochujang-salmon', amount: 2, unit: 'tbsp', assignedDate: null },
              ]
            : Array.from({ length: MULTI_SOURCE.has(name) ? 3 : 1 }, (_, k) => {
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
      ingredientType: 'Starch',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      pantryStatus: 'out_of_stock',
      sources: [],
    },
    {
      id: 91,
      ingredientId: 191,
      name: 'Kosher Salt',
      amountTotal: null,
      unit: null,
      source: 'staple',
      store: 'Food Lion',
      aisle: 'Middle Aisles',
      ingredientType: 'Spices',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      pantryStatus: 'out_of_stock',
      sources: [],
    },
    {
      id: 92,
      ingredientId: 192,
      name: 'Extra Virgin Olive Oil',
      amountTotal: null,
      unit: null,
      source: 'staple',
      store: 'Food Lion',
      aisle: 'Middle Aisles',
      ingredientType: 'Flavors',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      pantryStatus: 'out_of_stock',
      sources: [],
    },
    {
      id: 93,
      ingredientId: 193,
      name: 'Garlic',
      amountTotal: null,
      unit: null,
      source: 'staple',
      store: 'Food Lion',
      aisle: 'Produce',
      ingredientType: 'Vegetable',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      pantryStatus: 'out_of_stock',
      sources: [],
    },
  ],
  pantryCovered: [
    {
      id: 95,
      ingredientId: 302,
      name: 'Turmeric',
      amountTotal: 1,
      unit: 'tsp',
      quantities: [{ amount: 1, unit: 'tsp' }],
      source: 'from_component',
      pantryCovered: true,
      store: 'Food Lion',
      aisle: 'Middle Aisles',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      preferredBrand: null,
      pantryStatus: 'in_stock',
      sources: [
        {
          recipeId: 204,
          recipeTitle: 'Shawarma-Spiced Chicken (Marinated Freezer Bags)',
          recipeSlug: 'shawarma-chicken',
          amount: 1,
          unit: 'tsp',
          assignedDate: null,
        },
      ],
    },
    {
      id: 96,
      ingredientId: 262,
      name: 'Extra Virgin Olive Oil',
      amountTotal: 2,
      unit: 'tbsp',
      quantities: [{ amount: 2, unit: 'tbsp' }, { amount: null, unit: null }],
      source: 'from_meal',
      pantryCovered: true,
      store: 'Food Lion',
      aisle: 'Middle Aisles',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      preferredBrand: null,
      pantryStatus: 'in_stock',
      sources: [
        { recipeId: 101, recipeTitle: 'White Bean Chicken Chili', recipeSlug: 'white-bean-chicken-chili', amount: 2, unit: 'tbsp', assignedDate: null },
        { recipeId: 104, recipeTitle: 'Chicken Souvlaki Plate', recipeSlug: 'chicken-souvlaki-plate', amount: null, unit: null, assignedDate: null },
        { recipeId: 209, recipeTitle: 'Tzatziki (Fridge Batch)', recipeSlug: 'tzatziki', amount: null, unit: null, assignedDate: null },
      ],
    },
    {
      id: 97,
      ingredientId: 264,
      name: 'Oregano',
      amountTotal: 2,
      unit: 'tsp',
      quantities: [{ amount: 2, unit: 'tsp' }, { amount: null, unit: null }],
      source: 'from_meal',
      pantryCovered: true,
      store: 'Food Lion',
      aisle: 'Middle Aisles',
      isSpecialtyStore: false,
      status: 'needed',
      skipReason: null,
      substitutedIngredientName: null,
      preferredBrand: null,
      pantryStatus: 'in_stock',
      sources: [
        { recipeId: 101, recipeTitle: 'White Bean Chicken Chili', recipeSlug: 'white-bean-chicken-chili', amount: 2, unit: 'tsp', assignedDate: null },
        { recipeId: 104, recipeTitle: 'Chicken Souvlaki Plate', recipeSlug: 'chicken-souvlaki-plate', amount: null, unit: null, assignedDate: null },
      ],
    },
  ],
}

// Session 11: `sourcingType` was 'Grocery' for every fixture — a value the
// schema doesn't even allow (`sourcing_type` is 'By Exception' |
// 'Auto-Trigger' | NULL). It made the staples pass render an empty state
// forever, which proves nothing. Now it's derived: anything out of stock
// is an Auto-Trigger staple, which is the shape of the real backlog.
const pantryItem = (name: string, status: string, store: string, freq: string, probablyOut = false, preferredBrand: string | null = null) => ({
  ingredientId: Math.floor(Math.random() * 100000),
  name,
  status,
  lastPurchasedAt: '2026-07-28T00:00:00Z',
  lastAuditedAt: null,
  manualOverride: false,
  sourcingType: status === 'in_stock' ? 'By Exception' : 'Auto-Trigger',
  usageFrequency: freq,
  defaultStore: store,
  // Session 9: the expand panel shows this, and the grocery row shows it
  // to the shopper. One fixture carries a real value so both paths are
  // eye-verifiable rather than only reachable when production has data.
  preferredBrand,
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
        pantryItem('Bell Pepper, Red (Large)', 'in_stock', 'Food Lion', 'Weekly', false, "Nature's Own — organic"),
        pantryItem('Broccolini (not Broccoli Rabe)', 'out_of_stock', 'Food Lion', 'Weekly'),
        pantryItem('Scallions', 'out_of_stock', 'Food Lion', 'Weekly', true),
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
        pantryItem('Gochujang (Sunchang, mild)', 'out_of_stock', 'GMart', 'Monthly'),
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
      items: [pantryItem('Unsweetened Full-Fat Greek Yogurt', 'in_stock', 'Food Lion', 'Weekly'), pantryItem('Salted Cultured Butter', 'out_of_stock', 'Food Lion', 'Weekly')],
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
  // Session 9: Pick renders a section per slot, so a stub that only
  // ever emits 'dinner' proves nothing about four of the five new
  // sections. Cycled deterministically rather than derived from
  // mealType — this fixture library has no Snack rows, and the point
  // here is to exercise the layout, not the taxonomy.
  slot: (['dinner', 'lunch', 'breakfast', 'snack', 'batch_prep'] as const)[i % 5],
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

/**
 * Realistic recipe-detail bodies, added so the EDIT screen can be
 * eye-verified — the stub used to return ingredients: [] for every slug,
 * which meant /recipes/:slug/edit rendered an empty editor and proved
 * nothing.
 *
 * These three slugs reproduce the three real duplicate classes found in
 * production D1 (see docs/PROGRESS.md), so the editor's duplicate-finding
 * panel can be exercised against each without a passcode or a database:
 *
 *  - REDUNDANT BLANK  arepitas: "Vegetable Oil — 1 cup, for frying" plus a
 *    second all-null "Vegetable Oil" row. Garbage from a failed import
 *    match; safe to delete.
 *  - REPEATED USE     beef-with-broccoli: "Cornstarch — 0.5 tsp" and
 *    "Cornstarch — 2 tsp". Both real (marinade + sauce). Must NOT be
 *    offered for deletion.
 *  - POSSIBLE LINK    crispy-rice-salad: a blank linked row for
 *    "Short-Grain Rice (Sushi Rice)" beside an unlinked free-text row
 *    "steamed white rice". Same ingredient; the importer's matcher missed.
 *    A human call the editor should make one click.
 */
const ing = (
  name: string,
  amount: number | null,
  unit: string | null,
  ingredientId: number | null,
  prepNote: string | null = null,
  group: string | null = null,
  isOptional = false,
) => ({ name, amount, unit, prepNote, group, isOptional, ingredientId })

const step = (stepNumber: number, text: string) => ({ stepNumber, text, durationMinutes: null, isPassive: false, station: null })

const DETAIL_BODIES: Record<string, { ingredients: ReturnType<typeof ing>[]; steps: ReturnType<typeof step>[] }> = {
  'arepitas-de-yuca-cassava-fritters': {
    ingredients: [
      ing('Yuca (Cassava)', 2, 'lb', 301, 'peeled and grated'),
      ing('Yuca (Cassava)', null, null, 301),
      ing('Vegetable Oil', 1, 'cup', 302, 'for frying'),
      ing('Vegetable Oil', null, null, 302),
      ing('Queso de Freír', 8, 'oz', 303, 'grated'),
      ing('Kosher Salt', 1, 'tsp', 304),
      ing('Large Eggs', 2, null, 305, 'beaten'),
    ],
    steps: [
      step(1, 'Peel and grate 2 lb of yuca on the large holes of a box grater, then squeeze it dry in a clean towel.'),
      step(2, 'Fold in 8 oz grated queso de freír, 2 beaten eggs and 1 tsp kosher salt until it holds together.'),
      step(3, 'Heat 1 cup vegetable oil to 350°F and fry the fritters in batches until deep golden, about 3 minutes a side.'),
    ],
  },
  'beef-with-broccoli': {
    ingredients: [
      ing('Flank/Strip Steak', 1, 'lb', 401, 'flank, hanger, or flap, cut into ¼-inch-thick strips'),
      ing('Flank/Strip Steak', null, null, 401),
      ing('Cornstarch', 0.5, 'tsp', 402, null, 'For the marinade'),
      ing('Cornstarch', 2, 'tsp', 402, null, 'For the sauce'),
      ing('Granulated Sugar', 0.5, 'tsp', 403, null, 'For the marinade'),
      ing('Granulated Sugar', 1, 'tbsp', 403, null, 'For the sauce'),
      ing('Broccoli', 1, 'lb', 404, 'cut into florets'),
      ing('Soy Sauce', 3, 'tbsp', 405),
      ing('Toasted sesame oil', null, null, null, 'to finish', null, true),
    ],
    steps: [
      step(1, 'Toss the sliced beef with ½ tsp cornstarch, ½ tsp sugar and 1 tbsp of the soy sauce. Rest 20 minutes.'),
      step(2, 'Whisk the remaining 2 tsp cornstarch, 1 tbsp sugar and 2 tbsp soy sauce with ¼ cup water.'),
      step(3, 'Sear the beef in a ripping-hot wok, add the broccoli and a splash of water, then the sauce.'),
    ],
  },
  'crispy-rice-salad': {
    ingredients: [
      ing('steamed white rice', 3, 'cup', null, 'day-old, cold'),
      ing('Short-Grain Rice (Sushi Rice)', null, null, 501),
      ing('Roasted Peanuts', 0.5, 'cup', 502, 'roughly chopped'),
      ing('Fresh Mint', 1, 'cup', 503, 'leaves picked'),
      ing('Fish Sauce', 3, 'tbsp', 504),
      ing('Lime', 2, null, 505, 'juiced'),
      ing('red curry paste', 2, 'tbsp', null),
    ],
    steps: [
      step(1, 'Crumble 3 cups of cold rice with 2 tbsp red curry paste until every grain is coated.'),
      step(2, 'Fry in a thin film of oil, pressing into a cake, until the underside is deep gold and crisp.'),
      step(3, 'Break up the crust and toss with 3 tbsp fish sauce, the juice of 2 limes, mint and peanuts.'),
    ],
  },
}

/** A broader ingredient master list so the editor's link picker returns
 *  something to arrow through, and so the query actually filters. */
const INGREDIENT_MASTER = [
  { id: 301, name: 'Yuca (Cassava)' },
  { id: 302, name: 'Vegetable Oil' },
  { id: 303, name: 'Queso de Freír' },
  { id: 401, name: 'Flank/Strip Steak' },
  { id: 402, name: 'Cornstarch' },
  { id: 404, name: 'Broccoli' },
  { id: 405, name: 'Soy Sauce' },
  { id: 501, name: 'Short-Grain Rice (Sushi Rice)' },
  { id: 502, name: 'Roasted Peanuts' },
  { id: 506, name: 'Long-Grain Rice (Jasmine)' },
  { id: 507, name: 'Brown Rice' },
  { id: 508, name: 'Red Curry Paste' },
  { id: 509, name: 'Rice Vinegar' },
  { id: 900, name: 'Fresh Ginger, hand-sized piece' },
].map((r) => ({ ...r, defaultStore: 'Food Lion', groceryLocation: ['Produce'], neverPurchase: false }))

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
      mealTypes: [
        { name: 'Main', count: 40 },
        { name: 'Sandwich/Wrap', count: 31 },
        { name: 'Bowl', count: 26 },
        { name: 'Pasta/Noodle', count: 22 },
        { name: 'Soup', count: 11 },
        { name: 'Salad', count: 16 },
        { name: 'Pizza', count: 5 },
        { name: 'Breakfast', count: 25 },
        { name: 'Snack', count: 20 },
      ],
      equipment: [{ name: 'Dutch oven', count: 20 }, { name: 'Sheet pan', count: 15 }],
      effortCounts: { low: 40, medium: 120, project: 6 },
    },
  ],
  [/\/api\/pick$/, { planId: 1, seed: 1, cards: RECIPES.slice(0, 6).map(pickCard), shortfalls: [], breakfasts: [{ recipeId: 11, slug: 'shakshuka', title: 'Shakshuka with Feta and Toasted Pita', heroImageKey: null, cookTimeMinutes: 25 }], nudge: null }],
  // `/api/ingredients?q=` is handled specially below — it has to actually
  // filter against INGREDIENT_MASTER, or the editor's link picker reads as
  // broken rather than stubbed.
  // `/api/ops` is handled specially below — it has to echo the posted
  // opIds back in the `{ results: [{ opId, applied }] }` shape the write
  // queue actually parses.
  // `rotation` and the cleanup totals are not optional to the component
  // that reads them — Settings maps straight over both, so a stub missing
  // a key crashes the screen into the ErrorBoundary and reads exactly like
  // an app bug. Same trap as the recipe-detail route noted below.
  // Session 9: the Snacks & Extras section offers pantry snacks alongside
  // snack recipes, and the two have different add actions. Without this
  // route half that section renders as an empty state and proves nothing.
  [
    /\/api\/ingredients\/snacks$/,
    [
      { ingredientId: 901, name: "Lay's Classic Potato Chips", preferredBrand: "Lay's — Barbecue", defaultStore: 'Food Lion', status: 'out_of_stock' },
      { ingredientId: 902, name: 'Takis Fuego', preferredBrand: null, defaultStore: 'Compare Foods', status: 'in_stock' },
      { ingredientId: 903, name: 'Pocky (Chocolate)', preferredBrand: null, defaultStore: 'GMart', status: 'out_of_stock' },
      { ingredientId: 904, name: 'Dark Chocolate Almonds', preferredBrand: null, defaultStore: "Sam's Club", status: 'out_of_stock' },
    ],
  ],
  [/\/api\/settings$/, { settings: {}, rotation: [] }],
  [/\/api\/cleanup\/unmatched$/, { totals: { groups: 0, lines: 0, suggested: 0, undecided: 0 }, groups: [] }],  // Session 11 — Settings' "fill in what's missing" hub. All three exist
  // so the screens behind it render against something rather than their
  // empty states, which is the whole point of this harness.
  [
    /\/api\/cleanup\/duplicates$/,
    {
      totals: { pairs: 2, identical: 1, vague: 2 },
      truncated: false,
      pairs: [
        {
          kind: 'identical',
          a: { ingredientId: 1, name: 'Scallions', ingredientType: 'Vegetable', defaultStore: 'Food Lion', neverPurchase: false, usageCount: 12 },
          b: { ingredientId: 2, name: 'Scallion', ingredientType: null, defaultStore: null, neverPurchase: false, usageCount: 1 },
        },
        {
          kind: 'contained',
          a: { ingredientId: 3, name: 'Olive Oil', ingredientType: 'Oil', defaultStore: 'Food Lion', neverPurchase: false, usageCount: 30 },
          b: { ingredientId: 4, name: 'Extra Virgin Olive Oil', ingredientType: 'Oil', defaultStore: null, neverPurchase: false, usageCount: 2 },
        },
      ],
      // Session 11: the vague tier — a generic row beside its specific
      // siblings. Taken from the real table; "Vinegar" genuinely sits
      // beside seven named vinegars in production.
      vague: [
        {
          ingredient: { ingredientId: 10, name: 'Vinegar', ingredientType: 'Condiment/Sauce', defaultStore: null, neverPurchase: false, usageCount: 1 },
          candidates: [
            { ingredientId: 11, name: 'Rice Vinegar', ingredientType: 'Condiment/Sauce', defaultStore: 'GMart', neverPurchase: false, usageCount: 10, adds: 'rice' },
            { ingredientId: 12, name: 'Red Wine Vinegar', ingredientType: 'Condiment/Sauce', defaultStore: null, neverPurchase: false, usageCount: 7, adds: 'red wine' },
          ],
        },
        {
          ingredient: { ingredientId: 13, name: 'Wings', ingredientType: 'Protein', defaultStore: null, neverPurchase: false, usageCount: 0 },
          candidates: [
            { ingredientId: 14, name: 'Chicken Wings', ingredientType: 'Protein', defaultStore: 'Food Lion', neverPurchase: false, usageCount: 2, adds: 'chicken' },
          ],
        },
      ],
    },
  ],
  [
    /\/api\/recipes\/gaps$/,
    {
      totals: { photo: 3, steps: 2, source: 2, mealType: 2, cuisine: 1, cookTime: 0, ingredients: 1 },
      recipes: [
        {
          recipeId: 1,
          slug: RECIPES[0].slug,
          title: RECIPES[0].title,
          isComponent: false,
          gaps: { photo: true, steps: true, source: true, mealType: true, cuisine: false, cookTime: false, ingredients: false },
        },
        {
          recipeId: 2,
          slug: RECIPES[1].slug,
          title: RECIPES[1].title,
          isComponent: false,
          gaps: { photo: true, steps: false, source: false, mealType: false, cuisine: false, cookTime: false, ingredients: false },
        },
        {
          // A component: exempt from photo/cuisine/source/mealType, but a
          // component with no ingredients is a real fault and must show.
          recipeId: 3,
          slug: 'chicken-stock',
          title: 'Batch Chicken Stock (Frozen Quarts)',
          isComponent: true,
          gaps: { photo: true, steps: true, source: true, mealType: true, cuisine: true, cookTime: false, ingredients: true },
        },
      ],
    },
  ],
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

  const searchMatch = url.match(/\/api\/ingredients\?q=([^&]*)/)
  if (searchMatch) {
    const q = decodeURIComponent(searchMatch[1]).toLowerCase()
    const hits = q.length === 0 ? [] : INGREDIENT_MASTER.filter((r) => r.name.toLowerCase().includes(q)).slice(0, 10)
    return new Response(JSON.stringify(hits), { status: 200, headers: { 'Content-Type': 'application/json' } })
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
        // Falls back to the arepitas body rather than an empty one: a slug
        // with no entry here should still exercise the editor, not render a
        // blank form that reads like a bug.
        ingredients: (DETAIL_BODIES[slug] ?? DETAIL_BODIES['arepitas-de-yuca-cassava-fritters']).ingredients,
        steps: (DETAIL_BODIES[slug] ?? DETAIL_BODIES['arepitas-de-yuca-cassava-fritters']).steps,
        components:
          slug === 'crispy-rice-salad'
            ? [{ slug: 'charred-cabbage', title: 'Charred Cabbage with Brown Butter Breadcrumbs', isRequired: true, heroImageKey: null, inStock: true }]
            : [],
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
