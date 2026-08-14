import { describe, expect, it } from 'vitest'
import { parseCookbookBody } from './cookbook-parser.ts'

const YAKI_UDON = `> The Wok, p. 322 — Yield: Serves 4 · Active: 10 min · Total: 10 min
## Ingredients
- ¼ cup (60 ml) dashi
- 2 tablespoons (30 ml) light soy sauce or shoyu
- 1 tablespoon (15 ml) mirin
- 4 cups leftover cooked or blanched vegetables (such as spinach, cabbage, bean sprouts, or green beans), roughly chopped
- Toasted sesame seeds, for garnish
## Directions
1. Whisk together the dashi, soy sauce, mirin, vinegar, and sesame oil in a small bowl.
2. Place the leftover vegetables in a serving bowl. Pour the dressing over the top and toss to combine.`

const GREEK_PIZZA = `> Nutri Ninja, p. 138 — Yield: 12 servings · Prep: 1 hour · Cook: 20-25 min
## Ingredients
### Pizza Dough
- 1 packet (1/4 ounce) active dry yeast
- 1 teaspoon sugar
- 1 1/4 cups warm water (105-110°F)
### Toppings
- Your favorite pizza sauce
- 1 1/2 cups low-fat mozzarella cheese
## Directions
1. For dough: Combine the yeast, sugar, and warm water in a small bowl and set aside until foamy, about 5 minutes.
## Notes
- Freezes well for up to 3 months.`

const FREE_TEXT = `Turkey club on toasted sourdough, hold the mayo. Maizah likes extra bacon.`

const SHREDDED_CHICKEN_FILLING = `> The Dominican Kitchen, p. 46 — referenced as "1 recipe Shredded Chicken Filling" in Pastelitos de Pollo (p. 29)
## Ingredients
- Not captured — page 46 wasn't photographed.
## Directions
- Not captured.
## Notes
- Per the book's description: shredded chicken cooked in a tomato-based sofrito sauce.`

// Verbatim from Greek Pizza Night's real body (data/notion-export/) — not
// synthetic. "Reserved flour"/"Reserved water" refer to portions already
// measured out earlier in this same recipe, never something to buy.
const RESERVED_LINES_CASE = `> Nutri Ninja, p. 138 — Yield: 12 servings · Prep: 1 hour · Cook: 20-25 min
## Ingredients
- 4 cups all-purpose flour
- 1/2 cup olive oil
- Reserved flour
- Reserved water
## Directions
1. Combine everything.`

const PEANUT_ALLERGY_CASE = `> The Wok, p. 250 — Yield: Serves 4 · Active: 20 min · Total: 20 min
## Ingredients
- 2 tablespoons (30 ml) peanut, rice bran, or other neutral oil
- ~~Crushed roasted peanuts~~ (omitted — peanut allergy)
- Thinly sliced scallions, for garnish
## Directions
1. Heat the oil in a wok.`

describe('parseCookbookBody', () => {
  it('parses servings and active/prep minutes from the header line', () => {
    const result = parseCookbookBody(GREEK_PIZZA)
    expect(result.servings).toBe(12)
    expect(result.prepMinutes).toBe(60)
  })

  it('parses "Active" as prep time for The Wok-style headers', () => {
    const result = parseCookbookBody(YAKI_UDON)
    expect(result.prepMinutes).toBe(10)
  })

  it('parses ingredient bullets with amount/unit/descriptor', () => {
    const result = parseCookbookBody(YAKI_UDON)
    expect(result.ingredients[0]).toMatchObject({ amount: 0.25, unit: 'cup', descriptor: 'dashi', group: null })
  })

  it('assigns ### subheadings as ingredient groups', () => {
    const result = parseCookbookBody(GREEK_PIZZA)
    expect(result.ingredients.filter((i) => i.group === 'Pizza Dough')).toHaveLength(3)
    expect(result.ingredients.filter((i) => i.group === 'Toppings')).toHaveLength(2)
  })

  it('parses numbered steps', () => {
    const result = parseCookbookBody(YAKI_UDON)
    expect(result.steps).toHaveLength(2)
    expect(result.steps[0]).toMatch(/^Whisk together/)
  })

  it('joins ## Notes bullets into recipes.notes', () => {
    const result = parseCookbookBody(GREEK_PIZZA)
    expect(result.notes).toBe('Freezes well for up to 3 months.')
  })

  it('reports no structured content for free-text bodies', () => {
    const result = parseCookbookBody(FREE_TEXT)
    expect(result.hasStructuredContent).toBe(false)
    expect(result.ingredients).toHaveLength(0)
    expect(result.steps).toHaveLength(0)
  })

  it('never lets the word "peanut" survive into a parsed ingredient (D6 hard rule)', () => {
    const result = parseCookbookBody(PEANUT_ALLERGY_CASE)
    const allText = result.ingredients.map((i) => `${i.descriptor} ${i.prepNote ?? ''}`).join(' ')
    expect(allText.toLowerCase()).not.toContain('peanut')
  })

  it('drops a struck-through "(omitted ...)" ingredient line entirely', () => {
    const result = parseCookbookBody(PEANUT_ALLERGY_CASE)
    expect(result.ingredients).toHaveLength(2) // oil + scallions, not the omitted peanuts
  })

  it('normalizes the "peanut, rice bran, or other neutral oil" phrase to the household\'s real generic-oil ingredient name', () => {
    // Design-critique finding (2026-08-09): normalizing to the vaguer
    // "neutral oil" never matched anything in the master (live-confirmed
    // duplicate "Vegetable Oil" line on Recipe Detail) — "Vegetable Oil"
    // is the master's only generic, non-varietal oil entry, so
    // normalizing straight to it lets the ordinary matcher resolve it.
    const result = parseCookbookBody(PEANUT_ALLERGY_CASE)
    expect(result.ingredients[0].descriptor).toBe('vegetable oil')
  })

  /**
   * Live-confirmed grocery-list bug (design-critique 2026-08-09,
   * `.impeccable/critique/`): "Reserved flour" and "Reserved water"
   * reached a real shopping list as literal, unpurchasable item names.
   */
  it('drops "Reserved X" bullets entirely — they refer to material already accounted for in this recipe', () => {
    const result = parseCookbookBody(RESERVED_LINES_CASE)
    expect(result.ingredients).toHaveLength(2) // flour + olive oil, not the two Reserved lines
    expect(result.ingredients.map((i) => i.descriptor)).toEqual(['all-purpose flour', 'olive oil'])
  })

  it('treats "Not captured" placeholder lines as no content, not fake content', () => {
    const result = parseCookbookBody(SHREDDED_CHICKEN_FILLING)
    expect(result.hasStructuredContent).toBe(false)
    expect(result.ingredients).toHaveLength(0)
    expect(result.steps).toHaveLength(0)
    expect(result.notes).toMatch(/sofrito/)
  })
})
