# Cookbook Recipe Import — Execution Prompt (v1, 2026-07-17)

**Recommended model: Claude Sonnet 5** (Cowork session with the Notion connector + access to the `Personal Organization` folder). Run **one book per chat**: Session 1 = Dominican Kitchen (15 images), Session 2 = Nutrí Ninja (11), Sessions 3–4 = Wok (46, split roughly in half). Paste everything below the line as the prompt, and set the SESSION SCOPE line at the top.

---

SESSION SCOPE: [Dominican Kitchen | Nutrí Ninja | Wok — images IMG_7763–IMG_7785 | Wok — remainder]

I want you to import recipes from photos of my physical cookbooks into my Notion cooking system. Work directly through the Notion connector — don't ask me to paste data. Photos are in `Personal Organization/Cooking/Recipes/`, one subfolder per book: `Dominican Kitchen`, `Nutrí Ninja`, `Wok`. Only process the folder named in SESSION SCOPE.

## My system (verified live 2026-07-17 — re-fetch schemas before writing, don't restructure anything)

- `🍱 Meals` db `d048522f-bc25-43a6-b316-7bb757d9d924` (data source `collection://a857e5aa-bff7-4007-be3e-91f7ae5eb85f`). Key props: `Meal Type` (select: Breakfast, Sandwich/Wrap, Pasta/Noodle, Soup, Salad, Bowl, Pizza, Main, Side, Dessert — never invent options), `Cuisine` (34-option select — use only existing values; `Other` is the fallback), `Tags` (Healthy, Treat, Protein, Fast, Heavy, Weekend, Uses Leftovers, Gluten Free, Blackstone, Recently Added), `Cook Time` (Under 30 / 30-60 / 60-120 / 120+ Min), `Ingredients` (relation → Add to List), `🥩 Meal Components` (relation), `Requires Component?` (checkbox), `Recipe Link` (text), `Origin` (select).
- `🥩 Meal Components` db `4e776d53-4265-82b1-96a4-0120f0e13060` (data source `collection://8fb76d53-4265-83fb-b884-070dc7a90732`) — bulk-prep/freezer/staple items used by multiple meals. Same option conventions; `In Stock` checkbox (leave unchecked); `Origin`; `Ingredients` relation.
- `🛒 Add to List` db `3f2f52be-ecb3-4678-a95b-d355b2243609` (data source `collection://d7423ed0-c052-412c-9643-ecbb6f994d5e`) — ~315 ingredient rows. Props: `Ingredient Type`, `Grocery Location`, `Cooking Role(s)`, `Store`, `Stock Status`, `How often I use these`, `Sourcing Type`.
- Do NOT touch the formula/rollup layer (`Planned This Week`, `Needed This Week`, `Planned Meal Count`, `Needed Component Count`, `Used In Components`, `List`) — it powers my grocery list and updates itself through the relations.

## Step 0 — Preprocess images (HEIC → JPEG)

The photos are HEIC, which you can't read directly. In the shell: `pip install pillow-heif --break-system-packages`, then use pillow-heif + PIL to open each HEIC, `thumbnail((1600,1600))`, save as JPEG quality ~72 into your outputs folder, then Read each JPEG. **Wok images are two-page spreads photographed sideways — rotate 90° before saving** (check one first to determine direction). Process images in filename order; a single Wok recipe may span consecutive images (match by title/continuity) and some spreads contain two recipes.

## Step 1 — Transcribe and structure (no Notion writes yet)

For each recipe, extract: title (English; keep the native-language name too, e.g. "Habichuelas Guisadas (Stewed Red Beans)"), yield, prep/cook/total time, full ingredient list (all sub-sections, with quantities), all numbered directions, and any genuinely useful notes (storage, substitutions, make-ahead). Condense long headnote essays to 1–2 sentences of context — don't transcribe them verbatim. Record book + page number.

## Step 2 — Decide placement and properties

- **Meals vs Components:** standalone dishes → Meals. Batch staples, sauces, salsas, sides that exist to feed other dishes (e.g. stewed beans, chile oils, master sauces, doughs, stocks) → Meal Components. Smoothies → Meals (Breakfast). If genuinely both (a component that's also eaten alone, like my Gochujang Beef), create the Meal and note the duplication question in the review table instead of guessing.
- `Origin`: add one new select option per book — `Dominican Kitchen`, `Nutri Ninja`, `The Wok` — alongside the existing Original/Generated (do not modify those). Tag every imported row with its book.
- `Recipe Link`: set to `"<Book>, p. <page>"` (it's a text property).
- `Cook Time`: map total time to the bands. `Cuisine`: existing options only (Dominican, Chinese, Thai, Japanese, etc. all exist). `Tags`: apply judiciously (smoothies → Healthy/Fast; wok stir-fries that suit a flat-top griddle → Blackstone; long braises → Weekend/Heavy). Gluten Free only when actually true (soy sauce is not GF).
- **Dietary rules:** WE ARE BOTH ALLERGIC TO PEANUTS. Skip any recipe where peanuts/peanut butter/peanut oil are structural; if they're a trivially omittable garnish, import it and add a bolded "⚠ omit peanuts" substitution note at the top of the page body. List every skipped recipe in the review table. Pork and shrimp recipes: import normally (we limit them in planning, not in the library).

## Step 3 — Ingredient matching (be conservative)

Fetch the full Add to List db first and match by name against it, not from memory. Conventions to respect: "scallions" → `Green Onion`; "garlic cloves" → `Minced Garlic`; tomatoes are split (`Tomato (Roma)`/`(Big)`/`(Cherry)`); `Tortillas Small (Flour)` vs `Corn Tortillas` are distinct; generic staples (salt → `Coarse Kosher Salt`, neutral oil → `Vegetable Oil`, sugar → `Granulated Sugar`) already exist. Match on the shopping item, not the prep ("¼ cup chopped cilantro" → `Cilantro`). Don't create near-duplicates.

For genuinely new ingredients create the full row: `Ingredient Type`, `Grocery Location`, `Cooking Role(s)` where apt, `Stock Status` = Out of Stock, `How often I use these` (best guess), `Sourcing Type` (perishables → Auto-Trigger; shelf-stable pantry → By Exception), `Store` per my lanes: Aldi = cost staples, Sam's Club = bulk, Food Lion = default/catch-all, GMart = Asian ingredients (`Grocery Location: Asian Grocery Middle Aisles`), Compare Foods = Latin ingredients (`Grocery Location: Latin`). Dominican Kitchen pantry items (culantro, alcaparrado, Dominican oregano, plantains, yuca…) → Compare Foods/Latin. Wok pantry (Shaoxing wine → existing `Xiaoxing Wine`, black vinegar, Sichuan peppercorns…) → GMart/Asian. Skip non-purchasable items (water, ice).

## Step 4 — Review gate

Before writing anything to Notion, show me a compact review table: recipe | placement (Meal/Component) | type/cuisine/cook time/tags | matched ingredients | NEW ingredients (with drafted properties) | skipped-for-peanuts list | judgment calls. **Wait for my confirmation.**

## Step 5 — Write to Notion

After I confirm: create new Add to List rows first (batch via notion-create-pages), then Components, then Meals, wiring `Ingredients` relations (and `🥩 Meal Components` + `Requires Component? = true` where an imported meal uses an imported component, e.g. a bean dish served with an imported rice staple). Set each page's **content** (body) to the recipe in this format:

```
> <Book>, p. <page> — Yield: X · Prep: X · Cook: X

## Ingredients
- (sub-headers if the book uses them)

## Directions
1. …

## Notes
- (only if useful; include 1–2 sentence headnote context here)
```

Create pages with content in the same notion-create-pages call (properties + content together). Then verify: query each db for `Origin = <book>` and confirm the count matches the review table; spot-check one page's body and relations.

## Constraints

- Never invent select options beyond the three new Origin values. Never restructure schemas or views. The connector cannot delete pages — if you create something in error, rename it `ZZZ DELETE — <name>` and list it for me.
- If an image is illegible or ambiguous, list it by filename for me to re-shoot rather than guessing.
- End the session with: count imported per db, new ingredients created, skipped recipes, and any follow-ups.
