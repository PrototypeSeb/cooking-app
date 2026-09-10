import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sqlLiteral, jsonLiteral, insert, classifyIngredients, classifyRecipes } from './load-snacks.ts'

describe('sqlLiteral', () => {
  it('quotes strings and escapes embedded single quotes', () => {
    expect(sqlLiteral('Lay\'s Classic Potato Chips')).toBe("'Lay''s Classic Potato Chips'")
  })

  it('passes numbers through unquoted', () => {
    expect(sqlLiteral(0.5)).toBe('0.5')
    expect(sqlLiteral(0)).toBe('0')
  })

  it('renders booleans as 1/0', () => {
    expect(sqlLiteral(true)).toBe('1')
    expect(sqlLiteral(false)).toBe('0')
  })

  it('renders null as the SQL NULL keyword, not a string', () => {
    expect(sqlLiteral(null)).toBe('NULL')
  })
})

describe('jsonLiteral', () => {
  it('serializes a string array as a JSON array literal', () => {
    expect(jsonLiteral(['Tree Nuts'])).toBe('["Tree Nuts"]')
  })

  it('serializes an empty array (the schema default shape)', () => {
    expect(jsonLiteral([])).toBe('[]')
  })

  it('serializes a number array (depends_on_steps)', () => {
    expect(jsonLiteral([1, 2])).toBe('[1,2]')
  })
})

describe('insert', () => {
  it('builds a plain INSERT with quoted/escaped values', () => {
    const sql = insert('ingredients', { name: "Tajín Seasoning", never_purchase: 0, notion_page_id: null })
    expect(sql).toBe("INSERT INTO ingredients (name, never_purchase, notion_page_id) VALUES ('Tajín Seasoning', 0, NULL);")
  })

  it('appends an ON CONFLICT clause when given', () => {
    const sql = insert('ingredients', { name: 'X' }, 'ON CONFLICT(name) DO NOTHING')
    expect(sql).toBe("INSERT INTO ingredients (name) VALUES ('X') ON CONFLICT(name) DO NOTHING;")
  })
})

describe('classifyIngredients', () => {
  const seed = [{ name: 'A' }, { name: 'B' }, { name: 'C' }]

  it('splits into new vs. already-present by name', () => {
    const { newIngredients, skippedIngredients } = classifyIngredients(seed, new Set(['B']))
    expect(newIngredients.map((i) => i.name)).toEqual(['A', 'C'])
    expect(skippedIngredients.map((i) => i.name)).toEqual(['B'])
  })

  it('treats every ingredient as new against an empty existing set', () => {
    const { newIngredients, skippedIngredients } = classifyIngredients(seed, new Set())
    expect(newIngredients).toHaveLength(3)
    expect(skippedIngredients).toHaveLength(0)
  })

  it('treats every ingredient as already-present when all names match', () => {
    const { newIngredients, skippedIngredients } = classifyIngredients(seed, new Set(['A', 'B', 'C']))
    expect(newIngredients).toHaveLength(0)
    expect(skippedIngredients).toHaveLength(3)
  })
})

describe('classifyRecipes', () => {
  it('splits into new vs. already-present by slug, idempotent on a second pass', () => {
    const seed = [{ slug: 'stovetop-popcorn' }, { slug: 'guacamole' }]
    const firstRun = classifyRecipes(seed, new Set())
    expect(firstRun.newRecipes).toHaveLength(2)

    // Simulate the slugs now existing after the first run applied them.
    const secondRun = classifyRecipes(seed, new Set(seed.map((r) => r.slug)))
    expect(secondRun.newRecipes).toHaveLength(0)
    expect(secondRun.skippedRecipes).toHaveLength(2)
  })
})

// ── Seed file integrity ───────────────────────────────────────────────────
// These guard the actual shipped data/snacks/snack-seed.json, not just the
// loader logic — a malformed seed file would otherwise only surface as a
// cryptic D1 error mid-run against a real target.

interface SeedIngredient {
  name: string
  aliases: string[]
  ingredientType: string | null
  groceryLocation: string[]
  defaultStore: string | null
  usageFrequency: string | null
  sourcingType: string | null
  defaultUnit: string | null
  containsAllergens: string[]
  preferredBrand: string | null
}

interface SeedRecipeIngredient {
  displayText: string
  ingredientName: string
  amount: number | null
  unit: string | null
}

interface SeedRecipe {
  slug: string
  title: string
  mealType: string
  ingredients: SeedRecipeIngredient[]
  steps: { position: number; station: string | null }[]
}

interface SeedFile {
  ingredients: SeedIngredient[]
  recipes: SeedRecipe[]
}

const VALID_STORES = new Set(['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online', null])
const VALID_STATIONS = new Set(['stove', 'oven', 'prep', 'grill', 'blackstone', null])
// "peanut-free"/"peanut free" is an explicit, honest safety label (e.g. on
// the trail mix and mixed nuts ingredients) — the opposite of the thing
// this rule guards against — so it's the one allowed exception.
const PEANUT_PATTERN = /peanut(?!s?[\s-]?free)|reese|snickers|butterfinger|baby ruth|goober/i

// Frozen snapshot of the 393 real ingredient names confirmed live in D1
// (`SELECT name FROM ingredients ORDER BY name`) at authoring time
// (2026-09-10, per this session's task instructions). Deliberately NOT
// re-queried here — that would make this test network- and
// environment-dependent — so this only catches drift in the seed file
// itself, not drift in the live master since this snapshot was taken.
const MASTER_INGREDIENT_NAMES_SNAPSHOT = new Set([
  '. ground coriander', 'Adobo Seasoning', 'Ajíes Gustosos (Sweet Peppers)', 'Alcaparrado (Pimiento-Stuffed Olives)',
  'Aldi Gouda Mac', 'All Purpose Flour', 'Almond Milk (Unsweetened)', 'Almonds (Raw Unsalted)', 'American Cheese',
  'Anise Seed', 'Annatto Powder (Bija)', 'Apple Cider Vinegar', 'Apples', 'Arborio Rice', 'Artichokes', 'Arugula',
  'Asian Red Chile Flake', 'Asparagus', 'Avocado', 'Avocado (Frozen)', 'Avocado Oil', 'BBQ Sauce', 'Bacon',
  'Bacon Fat', 'Baguette', 'Baking Powder', 'Baking Soda', 'Balsamic Glaze', 'Balsamic Vinegar', 'Banana',
  'Banana Pepper', 'Basil (Fresh)', 'Basmati Rice', 'Bay Leaves', 'Beef Chuck', 'Beef Sausage', 'Beef Stock',
  'Bell Pepper', 'Better than Bouillon (chicken or mushroom)', 'Biscuits', 'Bitter Orange (Naranja Agria)',
  'Black Beans', 'Black Olives', 'Black Vinegar', 'Black-Eyed Peas', 'Blackberries', 'Block Cream Cheese',
  'Blueberries', 'Bok Choy', 'Bread Crumbs', 'Bread Flour', 'Broccoli', 'Brown Sugar', 'Brussels Sprouts',
  'Buffalo Sauce', 'Buttermilk', 'Butternut Squash', 'CFA Polynesian Sauce', 'Cabbage', 'Caesar Dressing',
  'Cajun Alfredo Sauce', 'Cajun Seasoning', 'Canned Corn', 'Canned Fruits', 'Canned Green Enchilada Sauce',
  'Canned Red/Pinto Beans', 'Canned Soup', 'Cannellini Beans', 'Capers', 'Cardamom Pod', 'Carrot', 'Cashews (Raw)',
  'Cauliflower', 'Cayenne Powder', 'Celery', 'Cereal', 'Cheddar', 'Cheddar Cheese Powder', 'Chia Seeds',
  'Chicken Bouillon Cube', 'Chicken Breast', 'Chicken Legs', 'Chicken Stock', 'Chicken Tenders', 'Chicken Thigh',
  'Chicken Wings', 'Chickpeas', 'Chihuahua', 'Chili Crisp (Lao Gan Ma)', 'Chili Powder', 'Chinese Broccoli',
  'Chipotles in Adobo', 'Chips', 'Chives', 'Ciabatta', 'Cilantro', 'Cinnamon (Dried)', 'Cinnamon Stick',
  'Coarse Kosher Salt', 'Coconut Milk', 'Corn On The Cob', 'Corn Tortillas', 'Cornmeal (Fine Yellow)', 'Cornstarch',
  'Cotija', 'Cremini Mushrooms', 'Croissant', 'Croutons', 'Crushed Tomatoes', 'Cucumber', 'Culantro (Recao)',
  'Cumin Seed', 'Dark Chocolate Chips', 'Dark Soy Sauce', 'Diced Green Chilies', 'Dijon Mustard', 'Dill (Dried)',
  'Distilled White Vinegar', 'Dominican Oregano', 'Dominican Salami', 'Doubanjiang (Fermented Chile Bean Paste)',
  'Dried Pasta, bronze cut', 'Dried Peppers (guajillo, arbol, etc)', 'Dried Pinto Beans', 'Eggplant', 'Eggs',
  'English Muffin', 'Evaporated Milk', 'Extra Virgin Olive Oil', 'Farfalle', 'Fennel Seed',
  'Fermented Black Beans (Douchi)', 'Feta', 'Firm Tofu', "Fish (Maizah's Choice)", 'Fish Sauce', 'Flank/Strip Steak',
  'Flour', 'French Fries', 'Freschetta', 'Fresh Noodles', 'Fried Shallots', 'Frozen Steak', 'Furikake',
  'Garam Masala', 'Garlic (Cloves)', 'Garlic Powder', 'Ginger', 'Goat Meat (Bone-In)',
  'Gochugaru (Korean Chile Flakes)', 'Gochujang', 'Goji Berries', 'Graham Crackers', 'Granola', 'Granulated Sugar',
  'Grapes', 'Greek Yogurt (Plain)', 'Green Beans', 'Green Curry Paste', 'Green Onion', 'Green Peas (Frozen)',
  'Ground Beef', 'Ground Black Pepper', 'Ground Chicken', 'Ground Cumin', 'Ground Pork', 'Gyoza',
  'Gyoza Wrappers', 'Halloumi', 'Ham', 'Harissa Paste', 'Hash Brown Potatoes', 'Heavy Cream', 'Hoisin',
  'Hondashi Powder', 'Honey', 'Honey Nut Cheerios', 'Hot Dog Buns', 'Hot Dogs', 'Hot sauce', 'Imitation Crab',
  'Instant Yeast', 'Jalapeño', 'Japanese Curry Roux', 'Japanese Pickles (Sunomono)', 'Jasmine Rice',
  'Jerk Marinade', 'Kabocha Squash', 'Kalamata Olives', 'Kale', 'Katsuobushi (Bonito Flakes)',
  'Kecap Manis (Sweet Soy Sauce)', 'Ketchup', 'Kimchi', 'Large Tortilla', 'Lasagna', 'Lemon', 'Lemongrass',
  'Lentils', 'Lettuce', 'Lime', 'Lime Juice', 'MSG', 'Makrut Lime Leaves', 'Mango (Frozen)', 'Maple Syrup',
  'Mashed Potato', 'Matzo Meal', 'Mayonnaise', 'Mexican Chorizo (Ground)', 'Milk', 'Minced Garlic', 'Mint (Fresh)',
  'Minute Rice', 'Mirin', 'Miso Paste', 'Mitsuba', 'Mixed Vegetables', 'Monterrey Jack', 'Morita Chili',
  'Mouthwash', 'Mozzarella', 'Mung Bean Sprouts', 'Mussels', 'Mustard', 'Mustard Seed', 'Napkins', 'Nori',
  'Nutmeg (Ground)', 'Oatmeal (Instant Packets)', 'Oats', 'Oaxaca Cheese', 'Orange', 'Oregano', 'Orzo', 'Oxiclean',
  'Oyster Sauce', 'Palm Sugar', 'Pancake Mix', 'Paneer', 'Panko Breadcrumbs', 'Parfait Yogurt', 'Parmesan',
  'Parmesan Pesto Sauce', 'Parsley (Fresh)', 'Pasta Salad Box', 'Pasta Shells', 'Pecorino Romano', 'Pepitas',
  'Pepper Jack', 'Pepperoni', 'Pickled Jalapeño', 'Pickled Red Ginger (Beni-Shoga)', 'Pickles', 'Pine Nuts',
  'Pineapple Juice', 'Pineapple Slices', 'Pita Bread', 'Pizza Crust', 'Pizza Sauce', 'Plantains (Green)',
  'Plantains (Ripe/Yellow)', 'Poblano Pepper', 'Pomegranate Juice', 'Popcorn', 'Pork Sausage', 'Pork Shoulder',
  'Portobello Mushrooms', 'Potato', 'Pretzel Crisps', 'Provolone Cheese', 'Queso de Freír', 'Quinoa',
  'Ramen Noodles', 'Ranch Dressing', 'Red Onion', 'Red Pepper Flake', 'Red Wine Vinegar', 'Refried Beans',
  'Relish', 'Rice Vermicelli', 'Rice Vinegar', 'Ricotta', 'Rigatoni', 'Roast Beef', 'Roasting Vegetable',
  'Rosemary (Dried)', 'Rotini', 'Rotisserie Chicken', 'Rum', 'Rye Bread', 'Sake', 'Salad Dressing', 'Salad Greens',
  'Salami', 'Salmon Fillets', 'Salsa', 'Salsa Verde (Jar)', 'Sambal Oelek', 'Sandwich Roll/Bun', 'Sardines',
  'Sazón', 'Sesame Oil', 'Sesame Seeds', 'Shallot', 'Shiitake Mushrooms (Fresh)', 'Shirataki Noodles',
  'Shirodashi', 'Shishito Peppers', 'Short-Grain Rice (Sushi Rice)', 'Shrimp', 'Sichuan Peppercorns',
  'Sliced Turkey', 'Smoked Paprika', 'Smoothie Yogurt', 'Sofrito', 'Soft/Silken Tofu', 'Sour Cream', 'Sourdough',
  'Soy Sauce', 'Spaghetti', 'Spam', 'Spanish Chorizo (Cured)', 'Spinach', 'Sriracha', 'Star Anise', 'Steak',
  'Stick Butter', 'Stir-Fry Noodles', 'Strawberries', 'Strawberries (Frozen)', 'Sundried Tomatoes', 'Sweet Potato',
  'Taco Seasoning', 'Tahini', 'Taquitos', 'Tarragon (Fresh)', 'Thai Basil', 'Thai Bird Chile',
  'Thick Wheat Noodles', 'Thyme (Dried)', 'Tofu', 'Togarashi (Japanese Chile Powder)', 'Tomatillo', 'Tomato (Big)',
  'Tomato (Cherry)', 'Tomato (Roma)', 'Tomato Juice', 'Tomato Paste', 'Tomato Sauce', 'Tomato Soup', 'Tomatoes',
  'Toothpaste', 'Tortellini', 'Tortilla Chips', 'Tortillas (Big)', 'Tortillas Small (Flour)', 'Tostada', 'Tuna',
  'Turkey Bacon', 'Turkey Breast (Raw)', 'Turkey Sausage', 'Turmeric', 'Vanilla Extract', 'Vegetable Broth',
  'Vegetable Oil', 'Vinegar', 'Vodka', 'Vodka Sauce', 'Waffle Fries', 'Waffles', 'Wakame', 'Wheat Noodles',
  'Whey Protein Powder', 'White Cheddar Puffs', 'White Onion', 'White Pepper (Ground)', 'White Wine Vinegar',
  'Whole Black Peppercorns', 'Whole Cloves', 'Whole Snapper', 'Wine', 'Wings', 'Worcestershire Sauce', 'Wrap',
  'Xiaoxing Wine', 'Yeast', 'Yoplait Yogurt', 'Yuca (Cassava)', 'Zucchini', 'c. tomato puree', 'fresh red chiles',
  'yellow onion',
])

function loadSeed(): SeedFile {
  const seedPath = path.join(import.meta.dirname, '..', 'data', 'snacks', 'snack-seed.json')
  return JSON.parse(readFileSync(seedPath, 'utf8'))
}

describe('data/snacks/snack-seed.json', () => {
  const seed = loadSeed()

  it('is within the requested size range', () => {
    expect(seed.ingredients.length).toBeGreaterThanOrEqual(60)
    expect(seed.ingredients.length).toBeLessThanOrEqual(80)
    expect(seed.recipes.length).toBeGreaterThanOrEqual(15)
    expect(seed.recipes.length).toBeLessThanOrEqual(25)
  })

  it('has no duplicate ingredient names (would collide with the UNIQUE(name) constraint)', () => {
    const names = seed.ingredients.map((i) => i.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('has no duplicate recipe slugs', () => {
    const slugs = seed.recipes.map((r) => r.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('never mentions peanuts anywhere — the household hard allergy rule', () => {
    for (const ing of seed.ingredients) {
      expect(ing.name, `ingredient name: ${ing.name}`).not.toMatch(PEANUT_PATTERN)
      for (const alias of ing.aliases) expect(alias, `alias of ${ing.name}: ${alias}`).not.toMatch(PEANUT_PATTERN)
    }
    for (const r of seed.recipes) {
      for (const ri of r.ingredients) {
        expect(ri.displayText, `${r.slug} ingredient: ${ri.displayText}`).not.toMatch(PEANUT_PATTERN)
      }
    }
  })

  it('sets preferred_brand to null on every ingredient (no invented brand preferences)', () => {
    for (const ing of seed.ingredients) {
      expect(ing.preferredBrand, `preferredBrand for ${ing.name}`).toBeNull()
    }
  })

  it('only uses the six real default_store values (or null)', () => {
    for (const ing of seed.ingredients) {
      expect(VALID_STORES.has(ing.defaultStore), `defaultStore "${ing.defaultStore}" on ${ing.name}`).toBe(true)
    }
  })

  it('every recipe is meal_type Snack', () => {
    for (const r of seed.recipes) expect(r.mealType).toBe('Snack')
  })

  it('every recipe step uses a valid station value (or null)', () => {
    for (const r of seed.recipes) {
      for (const step of r.steps) {
        expect(VALID_STATIONS.has(step.station), `${r.slug} step ${step.position} station "${step.station}"`).toBe(true)
      }
    }
  })

  it('every recipe ingredient resolves to either this seed file itself or the real ingredients master', () => {
    // Resolvable = this seed's own 79 ingredients (always inserted, or
    // already present) ∪ the frozen master snapshot above — the same
    // union load-snacks.ts's `resolvableNames` computes at run time
    // against the live DB. Confirms no recipe references a name that
    // would silently fall back to a display_text-only row.
    const resolvable = new Set([...seed.ingredients.map((i) => i.name), ...MASTER_INGREDIENT_NAMES_SNAPSHOT])
    for (const r of seed.recipes) {
      for (const ri of r.ingredients) {
        expect(resolvable.has(ri.ingredientName), `${r.slug}: "${ri.ingredientName}" not in the seed file or the master snapshot`).toBe(true)
      }
    }
  })

  it('every recipe step position is contiguous starting at 1 (matches recipe_steps.step_number)', () => {
    for (const r of seed.recipes) {
      const positions = r.steps.map((s) => s.position)
      expect(positions, r.slug).toEqual(Array.from({ length: r.steps.length }, (_, i) => i + 1))
    }
  })
})
