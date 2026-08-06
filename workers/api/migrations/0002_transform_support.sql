-- Transform support, Phase 1 (docs/PRD.md §9.3). Two additions beyond the
-- literal §5.2 schema, both discussed and approved before this phase's
-- code was written (see docs/PROGRESS.md).
--
-- (a) recipe_ingredients.ingredient_id becomes nullable, plus a new
--     display_text column. Cookbook recipe bodies (52 of them, extracted
--     from Notion page markdown) name ingredients that are NOT in the
--     curated 389-row ingredients master ("dashi", "mirin", "Reserved
--     water", "Black pepper, to taste" — kitchen staples and one-off
--     phrasing the household never bothered to catalog). Matched against
--     the master, this holds for roughly half of every cookbook
--     ingredient line. Without this column, the transform would have to
--     either silently drop those lines (violates the "never drop it"
--     instinct this codebase applies everywhere else — see §5.3, and
--     scripts/seed-raw.ts's blank-title handling) or invent throwaway
--     ingredients rows that would then pollute the grocery list and
--     pantry in later phases. A recipe_ingredients row now means either
--     "a real ingredient, in amount/unit" (ingredient_id set) or "this
--     literal line of text" (display_text set) — never neither.
--
-- (b) notion_page_id on recipes and ingredients. Phase 0's raw loader
--     (scripts/seed-raw.ts) was a destructive wipe-and-reload because it
--     only ever ran against local D1 scaffolding. The real §9.3 transform
--     is designed to run again — against remote D1, and again whenever
--     Notion data changes before the parallel run (§9.4) ends. Tracking
--     the source page ID turns that into an idempotent upsert instead of
--     a second destructive wipe against live data.
--
-- SQLite has no ALTER COLUMN, so both changes on `recipes` and
-- `recipe_ingredients` are done as a rebuild: create the new table shape,
-- copy rows across (translating nothing — 0001 only ever seeded the two
-- `users` rows, so there is no real data to migrate), drop the old table,
-- rename, and recreate indexes/triggers. `ingredients` only gains a
-- column, which SQLite's ALTER TABLE ADD COLUMN handles directly.
--
-- Confirmed empirically (reproduced against a scratch DB before trusting
-- it): SQLite refuses `DROP TABLE recipes` while any trigger elsewhere in
-- the schema references `recipes` in its body — even a trigger on a
-- different table (recipe_components' two "must be is_component=1"
-- triggers from 0001), and even though that trigger only fires on
-- INSERT/UPDATE to recipe_components, not on anything this migration
-- does. It errors as "no such table: main.recipes" the instant the DROP
-- runs. The fix is to drop those triggers first and recreate them
-- identically afterward — cheaper than the officially-documented
-- alternative (dropping and recreating the referencing tables too).

PRAGMA foreign_keys = OFF;

-- recipe_components' two triggers (0001) reference `recipes` in their
-- body and must be dropped before `recipes` can be, or DROP TABLE fails
-- (see note above). Recreated verbatim after the rebuild, below.
DROP TRIGGER trg_recipe_components_require_component_insert;
DROP TRIGGER trg_recipe_components_require_component_update;
-- Same for component_stock's single trigger.
DROP TRIGGER trg_component_stock_require_component_insert;

-- ── ingredients.notion_page_id ─────────────────────────────────────────
ALTER TABLE ingredients ADD COLUMN notion_page_id TEXT;
CREATE UNIQUE INDEX idx_ingredients_notion_page_id ON ingredients(notion_page_id)
  WHERE notion_page_id IS NOT NULL;

-- ── recipes: rebuild to add notion_page_id ─────────────────────────────
CREATE TABLE recipes_new (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT NOT NULL UNIQUE,
  title             TEXT NOT NULL,

  notion_page_id    TEXT, -- source Notion page id; lets the §9.3 transform
                          -- upsert instead of wipe-and-reload on rerun

  meal_type         TEXT CHECK (meal_type IS NULL OR meal_type IN (
                      'Breakfast', 'Sandwich/Wrap', 'Pasta/Noodle', 'Soup',
                      'Salad', 'Bowl', 'Pizza', 'Main', 'Side', 'Dessert'
                    )),

  cuisine           TEXT,

  cook_time_minutes INTEGER,
  prep_time_minutes INTEGER,
  servings          INTEGER NOT NULL DEFAULT 2,

  attributes        TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attributes)),
  equipment         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(equipment)),

  origin            TEXT CHECK (origin IS NULL OR origin IN (
                      'Original', 'Generated', 'The Wok', 'Dominican Kitchen',
                      'Nutri Ninja', 'Web', 'Manual'
                    )),
  source_citation   TEXT,
  source_url        TEXT,

  parent_recipe_id  INTEGER REFERENCES recipes_new(id),

  is_component      INTEGER NOT NULL DEFAULT 0 CHECK (is_component IN (0, 1)),
  keeps_days        INTEGER CHECK (keeps_days IS NULL OR is_component = 1),
  yield_amount      NUMERIC CHECK (yield_amount IS NULL OR is_component = 1),
  yield_unit        TEXT CHECK (yield_unit IS NULL OR is_component = 1),
  yield_portions    INTEGER CHECK (yield_portions IS NULL OR is_component = 1),

  recipe_verified   INTEGER NOT NULL DEFAULT 0 CHECK (recipe_verified IN (0, 1)),

  notes             TEXT,

  created_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_planned_at   TEXT,
  times_cooked      INTEGER NOT NULL DEFAULT 0
);

INSERT INTO recipes_new (
  id, slug, title, meal_type, cuisine, cook_time_minutes, prep_time_minutes,
  servings, attributes, equipment, origin, source_citation, source_url,
  parent_recipe_id, is_component, keeps_days, yield_amount, yield_unit,
  yield_portions, recipe_verified, notes, created_at, updated_at,
  last_planned_at, times_cooked
)
SELECT
  id, slug, title, meal_type, cuisine, cook_time_minutes, prep_time_minutes,
  servings, attributes, equipment, origin, source_citation, source_url,
  parent_recipe_id, is_component, keeps_days, yield_amount, yield_unit,
  yield_portions, recipe_verified, notes, created_at, updated_at,
  last_planned_at, times_cooked
FROM recipes;

DROP TABLE recipes;
ALTER TABLE recipes_new RENAME TO recipes;

CREATE UNIQUE INDEX idx_recipes_notion_page_id ON recipes(notion_page_id)
  WHERE notion_page_id IS NOT NULL;
CREATE INDEX idx_recipes_is_component ON recipes(is_component);
CREATE INDEX idx_recipes_parent_recipe_id ON recipes(parent_recipe_id);
CREATE INDEX idx_recipes_meal_type ON recipes(meal_type);

CREATE TRIGGER trg_recipes_updated_at
AFTER UPDATE ON recipes
FOR EACH ROW
BEGIN
  UPDATE recipes SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

-- Recreate the three triggers dropped above, verbatim (0001's definitions).
CREATE TRIGGER trg_recipe_components_require_component_insert
BEFORE INSERT ON recipe_components
FOR EACH ROW
WHEN (SELECT is_component FROM recipes WHERE id = NEW.component_recipe_id) != 1
BEGIN
  SELECT RAISE(ABORT, 'recipe_components.component_recipe_id must reference a recipe with is_component = 1');
END;

CREATE TRIGGER trg_recipe_components_require_component_update
BEFORE UPDATE ON recipe_components
FOR EACH ROW
WHEN (SELECT is_component FROM recipes WHERE id = NEW.component_recipe_id) != 1
BEGIN
  SELECT RAISE(ABORT, 'recipe_components.component_recipe_id must reference a recipe with is_component = 1');
END;

CREATE TRIGGER trg_component_stock_require_component_insert
BEFORE INSERT ON component_stock
FOR EACH ROW
WHEN (SELECT is_component FROM recipes WHERE id = NEW.recipe_id) != 1
BEGIN
  SELECT RAISE(ABORT, 'component_stock.recipe_id must reference a recipe with is_component = 1');
END;

-- ── recipe_ingredients: rebuild for nullable ingredient_id + display_text ──
CREATE TABLE recipe_ingredients_new (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id        INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id    INTEGER REFERENCES ingredients(id), -- nullable: see file header (a)

  display_text     TEXT, -- literal ingredient-line text when it doesn't
                         -- match anything in the ingredients master
                         -- (e.g. "Reserved flour", "Black pepper, to taste")

  amount           NUMERIC,
  unit             TEXT,
  prep_note        TEXT,
  ingredient_group TEXT,

  is_optional      INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
  display_order     INTEGER NOT NULL DEFAULT 0,

  CHECK (ingredient_id IS NOT NULL OR display_text IS NOT NULL)
);

INSERT INTO recipe_ingredients_new (
  id, recipe_id, ingredient_id, amount, unit, prep_note, ingredient_group,
  is_optional, display_order
)
SELECT
  id, recipe_id, ingredient_id, amount, unit, prep_note, ingredient_group,
  is_optional, display_order
FROM recipe_ingredients;

DROP TABLE recipe_ingredients;
ALTER TABLE recipe_ingredients_new RENAME TO recipe_ingredients;

CREATE INDEX idx_recipe_ingredients_recipe_id ON recipe_ingredients(recipe_id);
CREATE INDEX idx_recipe_ingredients_ingredient_id ON recipe_ingredients(ingredient_id);

PRAGMA foreign_keys = ON;
