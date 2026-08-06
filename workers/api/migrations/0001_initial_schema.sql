-- Initial schema, PRD §5.2.
--
-- Conventions used throughout:
--   * Booleans are INTEGER 0/1 (SQLite has no native boolean).
--   * Array fields (`foo[]` in the PRD) are TEXT columns holding a JSON
--     array, constrained with `json_valid()` but not validated element-by-
--     element — the app layer owns the enumerated value lists that are
--     genuinely open-ended (attributes, equipment, aliases, etc).
--   * Enums with an exhaustive list actually spelled out in §5.2 get a
--     real CHECK constraint. Enums the PRD describes only by count
--     (e.g. cuisine's "20 live values") are left as free TEXT, because
--     hardcoding a list the PRD itself doesn't enumerate would silently
--     go stale.
--   * `unit` columns are deliberately NOT constrained — §5.3 specifies a
--     canonical enum *plus freeform fallback*, so a CHECK here would
--     break the one column that's explicitly designed to be permissive.

PRAGMA foreign_keys = ON;

-- ── users ───────────────────────────────────────────────────────────────
-- Exactly two rows: Sebastian, Maizah. Seeded at the bottom of this file.
CREATE TABLE users (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL UNIQUE,
  avatar TEXT
);

-- ── recipes ─────────────────────────────────────────────────────────────
-- D1: Meals and Meal Components unified. `is_component` distinguishes them.
CREATE TABLE recipes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT NOT NULL UNIQUE,
  title             TEXT NOT NULL,

  meal_type         TEXT CHECK (meal_type IS NULL OR meal_type IN (
                      'Breakfast', 'Sandwich/Wrap', 'Pasta/Noodle', 'Soup',
                      'Salad', 'Bowl', 'Pizza', 'Main', 'Side', 'Dessert'
                    )), -- 1 meal unset in Notion (§4.6) — nullable to allow that row through

  cuisine           TEXT, -- 20 live values post-migration; PRD doesn't enumerate them, so left open

  cook_time_minutes INTEGER, -- 8 unset in Notion (§4.5); D3 — integer minutes, buckets derived for display
  prep_time_minutes INTEGER,
  servings          INTEGER NOT NULL DEFAULT 2,

  attributes        TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attributes)),
                    -- Healthy|Treat|Protein|Fast|Heavy|Weekend|Uses Leftovers|Gluten Free
  equipment         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(equipment)),
                    -- Blackstone|Oven|Slow Cooker|Wok|Air Fryer|...

  origin            TEXT CHECK (origin IS NULL OR origin IN (
                      'Original', 'Generated', 'The Wok', 'Dominican Kitchen',
                      'Nutri Ninja', 'Web', 'Manual'
                    )),
  source_citation   TEXT, -- e.g. "The Dominican Kitchen, p. 118" — citation, NOT a URL (§4.1 note)
  source_url        TEXT, -- for web imports only

  parent_recipe_id  INTEGER REFERENCES recipes(id), -- set when cloned (§6.8)

  is_component      INTEGER NOT NULL DEFAULT 0 CHECK (is_component IN (0, 1)),
  keeps_days        INTEGER CHECK (keeps_days IS NULL OR is_component = 1),
  yield_amount      NUMERIC CHECK (yield_amount IS NULL OR is_component = 1),
  yield_unit        TEXT CHECK (yield_unit IS NULL OR is_component = 1),
                    -- jars|cups|portions|loaves|lbs|quarts|...
  yield_portions    INTEGER CHECK (yield_portions IS NULL OR is_component = 1),

  recipe_verified   INTEGER NOT NULL DEFAULT 0 CHECK (recipe_verified IN (0, 1)),
                    -- false = AI draft, unconfirmed (§9.2)

  notes             TEXT,

  created_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_planned_at   TEXT,
  times_cooked      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_recipes_is_component ON recipes(is_component);
CREATE INDEX idx_recipes_parent_recipe_id ON recipes(parent_recipe_id);
CREATE INDEX idx_recipes_meal_type ON recipes(meal_type);

CREATE TRIGGER trg_recipes_updated_at
AFTER UPDATE ON recipes
FOR EACH ROW
BEGIN
  UPDATE recipes SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

-- ── ingredients ─────────────────────────────────────────────────────────
CREATE TABLE ingredients (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT NOT NULL UNIQUE,
  aliases            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(aliases)),
                     -- "scallion" → "Green Onion"; drives import fuzzy-matching

  ingredient_type    TEXT, -- 14 values in Notion, not individually enumerated in §5.2

  grocery_location   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(grocery_location)),
                     -- 11 aisle values, not individually enumerated in §5.2

  default_store      TEXT CHECK (default_store IS NULL OR default_store IN (
                       'Food Lion', 'GMart', 'Aldi', 'Compare Foods', 'Sam''s Club', 'Online'
                     )), -- exhaustive per §4.7's store distribution table

  is_specialty       INTEGER GENERATED ALWAYS AS (
                       default_store IN ('GMart', 'Compare Foods')
                     ) VIRTUAL, -- "derived: GMart | Compare Foods" per §5.2

  cooking_roles      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(cooking_roles)),
                     -- Salt-Fat-Acid Essential|Dried Flavorings|Baking|Frying|
                     -- Sauce Creation|Wet Flavoring|Meal Component (§6.11b)

  usage_frequency    TEXT CHECK (usage_frequency IS NULL OR usage_frequency IN (
                       'Daily', 'Weekly', 'Biweekly', 'Monthly', 'Rare'
                     )),

  sourcing_type      TEXT CHECK (sourcing_type IS NULL OR sourcing_type IN (
                       'By Exception', 'Auto-Trigger'
                     )), -- hidden from planning/shopping UI per §6.6 — settings-only

  default_unit       TEXT, -- deliberately unconstrained; see file header note on units

  contains_allergens TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(contains_allergens)),
                     -- drives D6 hard-rule enforcement (never recommend peanuts)

  substitutes        TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(substitutes))
                     -- ingredient_ids that can stand in; seeded in §9.2, learned from logged skips
);

CREATE INDEX idx_ingredients_default_store ON ingredients(default_store);

-- ── recipe_ingredients ──────────────────────────────────────────────────
-- D2: quantities are first-class. No uniqueness on (recipe_id, ingredient_id)
-- — the same ingredient can legitimately appear twice in one recipe (e.g.
-- divided use, or once in a marinade group and once as a garnish).
CREATE TABLE recipe_ingredients (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id        INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id    INTEGER NOT NULL REFERENCES ingredients(id),

  amount           NUMERIC, -- nullable: an unparseable amount must never drop the line (§5.3)
  unit             TEXT,    -- normalized enum + freeform fallback — intentionally unconstrained
  prep_note        TEXT,    -- "finely diced", "divided"
  ingredient_group TEXT,    -- "For the sauce" | null

  is_optional      INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
  display_order     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_recipe_ingredients_recipe_id ON recipe_ingredients(recipe_id);
CREATE INDEX idx_recipe_ingredients_ingredient_id ON recipe_ingredients(ingredient_id);

-- ── recipe_steps ────────────────────────────────────────────────────────
-- The four timeline fields ship now per §6.12b / D-21 even though the
-- timeline UI itself is Phase 7 — retrofitting later means regenerating
-- all 140 AI-drafted recipes a second time.
CREATE TABLE recipe_steps (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id         INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  step_number       INTEGER NOT NULL,
  text              TEXT NOT NULL,

  duration_minutes  INTEGER,
  is_passive        INTEGER NOT NULL DEFAULT 0 CHECK (is_passive IN (0, 1)), -- simmering vs. chopping
  depends_on_steps  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(depends_on_steps)), -- step numbers
  station           TEXT CHECK (station IS NULL OR station IN (
                      'stove', 'oven', 'prep', 'grill', 'blackstone'
                    )), -- drives equipment-contention warnings

  UNIQUE (recipe_id, step_number)
);

CREATE INDEX idx_recipe_steps_recipe_id ON recipe_steps(recipe_id);

-- ── recipe_components ───────────────────────────────────────────────────
-- D4: the meal → component chain the app resolves automatically.
CREATE TABLE recipe_components (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id           INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  component_recipe_id INTEGER NOT NULL REFERENCES recipes(id),
  is_required         INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),

  UNIQUE (recipe_id, component_recipe_id)
);

CREATE INDEX idx_recipe_components_recipe_id ON recipe_components(recipe_id);
CREATE INDEX idx_recipe_components_component_recipe_id ON recipe_components(component_recipe_id);

-- A "component" link must actually point at a recipe flagged is_component.
-- This is exactly the kind of drift §4.8 found in Notion (10 orphaned
-- components, a 5-meal Requires-Component discrepancy) — catch it at write time.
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

-- ── pantry_state ────────────────────────────────────────────────────────
-- 1:1 with ingredients — ingredient_id is the primary key, not a surrogate.
CREATE TABLE pantry_state (
  ingredient_id    INTEGER PRIMARY KEY REFERENCES ingredients(id),
  status           TEXT NOT NULL DEFAULT 'out_of_stock' CHECK (status IN (
                     'in_stock', 'out_of_stock', 'low'
                   )),
  last_purchased_at TEXT,
  last_audited_at   TEXT,
  manual_override   INTEGER NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1))
                    -- forces onto grocery list regardless of status; hidden from planning/shopping UI (§6.6)
);

-- ── component_stock ─────────────────────────────────────────────────────
-- 1:1 with recipes, components only — recipe_id is the primary key.
CREATE TABLE component_stock (
  recipe_id  INTEGER PRIMARY KEY REFERENCES recipes(id),
  in_stock   INTEGER NOT NULL DEFAULT 0 CHECK (in_stock IN (0, 1)),
  made_at    TEXT,
  expires_at TEXT -- derived from keeps_days at write time by the app
);

CREATE TRIGGER trg_component_stock_require_component_insert
BEFORE INSERT ON component_stock
FOR EACH ROW
WHEN (SELECT is_component FROM recipes WHERE id = NEW.recipe_id) != 1
BEGIN
  SELECT RAISE(ABORT, 'component_stock.recipe_id must reference a recipe with is_component = 1');
END;

-- ── images ──────────────────────────────────────────────────────────────
CREATE TABLE images (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL,
  is_hero      INTEGER NOT NULL DEFAULT 0 CHECK (is_hero IN (0, 1)),

  source       TEXT NOT NULL CHECK (source IN (
                 'ai', 'stock', 'user_photo', 'cookbook', 'placeholder'
               )),
  attribution  TEXT,
  license_note TEXT,
  captured_by  INTEGER REFERENCES users(id),
  captured_at  TEXT
);

CREATE INDEX idx_images_recipe_id ON images(recipe_id);

-- At most one hero image per recipe.
CREATE UNIQUE INDEX idx_images_one_hero_per_recipe ON images(recipe_id) WHERE is_hero = 1;

-- ── meal_plans ──────────────────────────────────────────────────────────
CREATE TABLE meal_plans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  period_type TEXT NOT NULL CHECK (period_type IN ('week', 'month')),
  start_date  TEXT NOT NULL
);

-- ── meal_plan_entries ───────────────────────────────────────────────────
CREATE TABLE meal_plan_entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id      INTEGER NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id),

  assigned_date TEXT, -- nullable: a meal can float in the pool, unassigned to a day
  slot          TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner', 'batch_prep')),
  position      INTEGER NOT NULL DEFAULT 0, -- ordering within the pool
  status        TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cooked', 'skipped')),
  auto_added    INTEGER NOT NULL DEFAULT 0 CHECK (auto_added IN (0, 1))
               -- true when pulled in automatically as a required component (D4)
);

CREATE INDEX idx_meal_plan_entries_plan_id ON meal_plan_entries(plan_id);
CREATE INDEX idx_meal_plan_entries_recipe_id ON meal_plan_entries(recipe_id);

-- ── grocery_lists ───────────────────────────────────────────────────────
CREATE TABLE grocery_lists (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id      INTEGER NOT NULL REFERENCES meal_plans(id),
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);

-- ── grocery_items ───────────────────────────────────────────────────────
-- Deliberately no UNIQUE(list_id, ingredient_id): §5.3 requires mismatched
-- units on the same ingredient to render as *separate* lines ("5 cloves +
-- 1 tbsp minced") rather than being force-merged or dropped.
CREATE TABLE grocery_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id       INTEGER NOT NULL REFERENCES grocery_lists(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),

  amount_total  NUMERIC, -- nullable — unparseable quantity degrades to a name-only line, never dropped
  unit          TEXT,

  source        TEXT NOT NULL CHECK (source IN ('from_meal', 'from_component', 'manual', 'staple')),
  store         TEXT,
  aisle         TEXT,

  status        TEXT NOT NULL DEFAULT 'needed' CHECK (status IN ('needed', 'bought', 'skipped')),
  resolved_at   TEXT,
  resolved_by   INTEGER REFERENCES users(id),
  skip_reason   TEXT CHECK (skip_reason IS NULL OR skip_reason IN (
                  'have_it', 'substituting', 'not_needed'
                ))
);

CREATE INDEX idx_grocery_items_list_id ON grocery_items(list_id);
CREATE INDEX idx_grocery_items_ingredient_id ON grocery_items(ingredient_id);

-- ── grocery_item_sources ────────────────────────────────────────────────
-- One row per PLANNED recipe that put an item on the list — deliberately
-- scoped to the current plan, not the full recipe-library relation. This
-- is the direct fix for §6.5.1's "Red Onion shows all 193 recipes" failure.
CREATE TABLE grocery_item_sources (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  grocery_item_id INTEGER NOT NULL REFERENCES grocery_items(id) ON DELETE CASCADE,
  recipe_id       INTEGER NOT NULL REFERENCES recipes(id),

  amount          NUMERIC, -- this recipe's specific contribution
  unit            TEXT,
  assigned_date   TEXT,    -- the day chip, carried through

  UNIQUE (grocery_item_id, recipe_id)
);

CREATE INDEX idx_grocery_item_sources_grocery_item_id ON grocery_item_sources(grocery_item_id);

-- ── household_rules ─────────────────────────────────────────────────────
-- Enforced constraints, not tags (D6). Note this is a second, complementary
-- mechanism to ingredients.contains_allergens[] — that column flags *any*
-- ingredient containing an allergen broadly, while a household_rules row
-- ties a specific rule to a specific ingredient. How the guided-pick
-- recommender (Phase 3) combines the two is not resolved by this schema;
-- flagged in docs/PROGRESS.md.
CREATE TABLE household_rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_type     TEXT NOT NULL CHECK (rule_type IN ('never_recommend', 'solo_lunch_only', 'minimize')),
  ingredient_id INTEGER REFERENCES ingredients(id),
  scope         TEXT,
  note          TEXT
);

CREATE INDEX idx_household_rules_ingredient_id ON household_rules(ingredient_id);

-- ── seed data ───────────────────────────────────────────────────────────
-- Exactly two users, per §5.2's comment on the table. household_rules rows
-- (peanuts/pork/shrimp) are NOT seeded here — they reference ingredient_id,
-- and no ingredients exist yet. They're inserted once real ingredient rows
-- land (§9.2/Phase 1), not as part of the schema migration.
INSERT INTO users (name) VALUES ('Sebastian'), ('Maizah');
