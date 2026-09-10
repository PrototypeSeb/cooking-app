-- Snacks, and the columns the app needs to author its own ingredients.
--
-- Four changes. Three are enum CHECK constraints, which SQLite can only
-- alter by rebuilding the table.
--
-- (a) recipes.meal_type gains 'Snack'.
--     The library has no snack representation at all, so the planner cannot
--     suggest one. meal_type is a *form* taxonomy (Bowl, Pasta/Noodle,
--     Sandwich/Wrap…), not a slot taxonomy, so 'Snack' is a genuinely new
--     shape of dish rather than a relabelling of an existing one. The same
--     list lives in `src/lib/mealTypes.ts` and, per-slot, in
--     `workers/api/src/pick/constraints.ts` — all three must agree.
--
-- (b) meal_plan_entries.slot gains 'snack'.
--     §6.7 shipped four slots. A snack is none of them: it is not cooked,
--     and folding it into batch_prep would put a bag of chips in the
--     freezer strip.
--
-- (c) ingredient_text_rules.action gains 'split', plus an `ingredient_ids`
--     column. The cleanup queue's remaining backlog is mostly lines naming
--     TWO ingredients ("White vinegar and Thai chile flakes"). Resolving
--     one means pointing a single normalized text at several ingredients,
--     and `normalized_text` is the primary key, so the extra targets cannot
--     live in the scalar `ingredient_id`. That column is untouched, so
--     every existing 'link' row keeps working.
--
-- (d) ingredients.preferred_brand — a plain ADD COLUMN, no rebuild.
--     "When we add Lay's to the list we want to know to get the Barbecue."
--     Free text, not an enum: brand and flavour preferences are household
--     trivia, not a taxonomy worth maintaining. NULL for all 393 existing
--     rows, which is the only honest default — the app must never invent a
--     preference nobody stated.
--
-- ══ Why this file does not look like migration 0002's rebuild ══════════
--
-- 0002 opens with `PRAGMA foreign_keys = OFF`. **That is a no-op on D1.**
-- Verified here: set it and read it back in the same batch and it still
-- reports 1, because SQLite ignores that pragma inside a transaction and D1
-- wraps every migration in one. 0002 got away with it only because it ran
-- when `recipes` had no referencing rows yet. It does now — nine tables,
-- ~2,900 rows — and `DROP TABLE recipes` fails instantly with
-- `FOREIGN KEY constraint failed`.
--
-- Three other escape hatches were tried and rejected, all verified against
-- local D1 rather than assumed:
--
--   * `PRAGMA defer_foreign_keys = ON` alone. Honored, and kept below for
--     the `parent_recipe_id` self-reference — rows are copied in id order,
--     so a child can land before its parent. But it does not rescue the
--     drop: SQLite treats DROP of a referenced parent as an implicit
--     DELETE, which increments the deferred-violation counter, and
--     re-inserting the same ids into a *different table object* never
--     decrements it. Fails at COMMIT.
--   * `PRAGMA legacy_alter_table = ON`, to stop a rename rewriting the
--     children's REFERENCES clauses. **Reads back as 1 but is not
--     honored** — after the rename, `images.recipe_id` said
--     `REFERENCES "recipes_old"(id)`. The pragma read-back is meaningless.
--   * `PRAGMA writable_schema = ON`, the documented way to edit a CHECK in
--     place. Blocked: `not authorized: SQLITE_AUTH`.
--
-- So every table that references `recipes` is rebuilt too, in the one order
-- that never drops a table anything still points at: copy recipes aside,
-- swap the new one into the name, rebuild each of the nine children onto
-- it, and only then drop the original. All nine are leaves (nothing
-- references them), which is what makes their drops free — re-verify that
-- before adding a tenth.
--
-- The column lists below were **generated from the live remote schema**,
-- not hand-typed, precisely because ten hand-copied column lists is ten
-- chances to silently drop a column. Row counts at generation time:
-- recipes 233 · images 86 · meal_plan_entries 34 · recipe_components 45 ·
-- recipe_ingredients 2171 · recipe_steps 279 · component_stock 39 ·
-- grocery_item_sources 289 · breakfast_rotation 2 · breakfast_suggestions 1
-- · ingredient_text_rules 136. Verify these after applying.
--
-- The whole file is one transaction: the two failed attempts above each
-- rolled back completely, leaving d1_migrations at 0008 and no debris.

PRAGMA defer_foreign_keys = ON;

-- All four reference `recipes` in their bodies, and SQLite refuses to drop
-- or rename a table while a trigger anywhere mentions it. Recreated
-- verbatim (0001's definitions) at the bottom of this file.
DROP TRIGGER trg_recipes_updated_at;
DROP TRIGGER trg_recipe_components_require_component_insert;
DROP TRIGGER trg_recipe_components_require_component_update;
DROP TRIGGER trg_component_stock_require_component_insert;

-- ── (d) ingredients.preferred_brand ───────────────────────────────────
ALTER TABLE ingredients ADD COLUMN preferred_brand TEXT;

-- ── recipes: widen meal_type with 'Snack' ─────────────────────────────
CREATE TABLE recipes_0009 (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT NOT NULL UNIQUE,
  title             TEXT NOT NULL,

  notion_page_id    TEXT, -- source Notion page id; lets the §9.3 transform
                          -- upsert instead of wipe-and-reload on rerun

  meal_type         TEXT CHECK (meal_type IS NULL OR meal_type IN (
                      'Breakfast', 'Sandwich/Wrap', 'Pasta/Noodle', 'Soup',
                      'Salad', 'Bowl', 'Pizza', 'Main', 'Side', 'Dessert', 'Snack'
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

  parent_recipe_id  INTEGER REFERENCES recipes_0009(id),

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
, cook_time_source TEXT);

INSERT INTO recipes_0009 ("id", "slug", "title", "notion_page_id", "meal_type", "cuisine", "cook_time_minutes", "prep_time_minutes", "servings", "attributes", "equipment", "origin", "source_citation", "source_url", "parent_recipe_id", "is_component", "keeps_days", "yield_amount", "yield_unit", "yield_portions", "recipe_verified", "notes", "created_at", "updated_at", "last_planned_at", "times_cooked", "cook_time_source")
SELECT "id", "slug", "title", "notion_page_id", "meal_type", "cuisine", "cook_time_minutes", "prep_time_minutes", "servings", "attributes", "equipment", "origin", "source_citation", "source_url", "parent_recipe_id", "is_component", "keeps_days", "yield_amount", "yield_unit", "yield_portions", "recipe_verified", "notes", "created_at", "updated_at", "last_planned_at", "times_cooked", "cook_time_source" FROM recipes;

-- The old table keeps its name until every child has been repointed at
-- the new one, so it is renamed aside rather than dropped. That rename
-- rewrites all nine children to `recipes_legacy_0009`; each child rebuild
-- below puts them back on `recipes`.
ALTER TABLE recipes RENAME TO recipes_legacy_0009;
ALTER TABLE recipes_0009 RENAME TO recipes;

-- recipes's four indexes are recreated only after the legacy table is
-- dropped, at the bottom of this file. A rename carries a table's indexes
-- with it under their existing names, so `recipes_legacy_0009` still owns
-- `idx_recipes_notion_page_id` until it is dropped — recreating them here
-- fails with `index ... already exists`.

-- ── images ────────────────────────────────────────────────────────
CREATE TABLE images_0009 (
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

INSERT INTO images_0009 ("id", "recipe_id", "r2_key", "is_hero", "source", "attribution", "license_note", "captured_by", "captured_at")
SELECT "id", "recipe_id", "r2_key", "is_hero", "source", "attribution", "license_note", "captured_by", "captured_at" FROM "images";

DROP TABLE "images";
ALTER TABLE images_0009 RENAME TO "images";

CREATE INDEX idx_images_recipe_id ON images(recipe_id);
CREATE UNIQUE INDEX idx_images_one_hero_per_recipe ON images(recipe_id) WHERE is_hero = 1;

-- ── meal_plan_entries ─────────────────────────────────────────────
CREATE TABLE meal_plan_entries_0009 (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id      INTEGER NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id),

  assigned_date TEXT, -- nullable: a meal can float in the pool, unassigned to a day
  slot          TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner', 'batch_prep', 'snack')),
  position      INTEGER NOT NULL DEFAULT 0, -- ordering within the pool
  status        TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cooked', 'skipped')),
  auto_added    INTEGER NOT NULL DEFAULT 0 CHECK (auto_added IN (0, 1))
               -- true when pulled in automatically as a required component (D4)
, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

INSERT INTO meal_plan_entries_0009 ("id", "plan_id", "recipe_id", "assigned_date", "slot", "position", "status", "auto_added", "updated_at")
SELECT "id", "plan_id", "recipe_id", "assigned_date", "slot", "position", "status", "auto_added", "updated_at" FROM "meal_plan_entries";

DROP TABLE "meal_plan_entries";
ALTER TABLE meal_plan_entries_0009 RENAME TO "meal_plan_entries";

CREATE INDEX idx_meal_plan_entries_plan_id ON meal_plan_entries(plan_id);
CREATE INDEX idx_meal_plan_entries_recipe_id ON meal_plan_entries(recipe_id);

-- ── recipe_components ─────────────────────────────────────────────
CREATE TABLE recipe_components_0009 (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id           INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  component_recipe_id INTEGER NOT NULL REFERENCES recipes(id),
  is_required         INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),

  UNIQUE (recipe_id, component_recipe_id)
);

INSERT INTO recipe_components_0009 ("id", "recipe_id", "component_recipe_id", "is_required")
SELECT "id", "recipe_id", "component_recipe_id", "is_required" FROM "recipe_components";

DROP TABLE "recipe_components";
ALTER TABLE recipe_components_0009 RENAME TO "recipe_components";

CREATE INDEX idx_recipe_components_recipe_id ON recipe_components(recipe_id);
CREATE INDEX idx_recipe_components_component_recipe_id ON recipe_components(component_recipe_id);

-- ── recipe_ingredients ────────────────────────────────────────────
CREATE TABLE recipe_ingredients_0009 (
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

INSERT INTO recipe_ingredients_0009 ("id", "recipe_id", "ingredient_id", "display_text", "amount", "unit", "prep_note", "ingredient_group", "is_optional", "display_order")
SELECT "id", "recipe_id", "ingredient_id", "display_text", "amount", "unit", "prep_note", "ingredient_group", "is_optional", "display_order" FROM "recipe_ingredients";

DROP TABLE "recipe_ingredients";
ALTER TABLE recipe_ingredients_0009 RENAME TO "recipe_ingredients";

CREATE INDEX idx_recipe_ingredients_recipe_id ON recipe_ingredients(recipe_id);
CREATE INDEX idx_recipe_ingredients_ingredient_id ON recipe_ingredients(ingredient_id);

-- ── recipe_steps ──────────────────────────────────────────────────
CREATE TABLE recipe_steps_0009 (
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

INSERT INTO recipe_steps_0009 ("id", "recipe_id", "step_number", "text", "duration_minutes", "is_passive", "depends_on_steps", "station")
SELECT "id", "recipe_id", "step_number", "text", "duration_minutes", "is_passive", "depends_on_steps", "station" FROM "recipe_steps";

DROP TABLE "recipe_steps";
ALTER TABLE recipe_steps_0009 RENAME TO "recipe_steps";

CREATE INDEX idx_recipe_steps_recipe_id ON recipe_steps(recipe_id);

-- ── component_stock ───────────────────────────────────────────────
CREATE TABLE component_stock_0009 (
  recipe_id  INTEGER PRIMARY KEY REFERENCES recipes(id),
  in_stock   INTEGER NOT NULL DEFAULT 0 CHECK (in_stock IN (0, 1)),
  made_at    TEXT,
  expires_at TEXT -- derived from keeps_days at write time by the app
);

INSERT INTO component_stock_0009 ("recipe_id", "in_stock", "made_at", "expires_at")
SELECT "recipe_id", "in_stock", "made_at", "expires_at" FROM "component_stock";

DROP TABLE "component_stock";
ALTER TABLE component_stock_0009 RENAME TO "component_stock";

-- ── grocery_item_sources ──────────────────────────────────────────
CREATE TABLE grocery_item_sources_0009 (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  grocery_item_id INTEGER NOT NULL REFERENCES grocery_items(id) ON DELETE CASCADE,
  recipe_id       INTEGER NOT NULL REFERENCES recipes(id),

  amount          NUMERIC, -- this recipe's specific contribution
  unit            TEXT,
  assigned_date   TEXT,    -- the day chip, carried through

  UNIQUE (grocery_item_id, recipe_id)
);

INSERT INTO grocery_item_sources_0009 ("id", "grocery_item_id", "recipe_id", "amount", "unit", "assigned_date")
SELECT "id", "grocery_item_id", "recipe_id", "amount", "unit", "assigned_date" FROM "grocery_item_sources";

DROP TABLE "grocery_item_sources";
ALTER TABLE grocery_item_sources_0009 RENAME TO "grocery_item_sources";

CREATE INDEX idx_grocery_item_sources_grocery_item_id ON grocery_item_sources(grocery_item_id);

-- ── breakfast_rotation ────────────────────────────────────────────
CREATE TABLE breakfast_rotation_0009 (
  recipe_id   INTEGER PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0, 
  auto_joined INTEGER NOT NULL DEFAULT 0 CHECK (auto_joined IN (0, 1)),
                                          
  added_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO breakfast_rotation_0009 ("recipe_id", "position", "auto_joined", "added_at")
SELECT "recipe_id", "position", "auto_joined", "added_at" FROM "breakfast_rotation";

DROP TABLE "breakfast_rotation";
ALTER TABLE breakfast_rotation_0009 RENAME TO "breakfast_rotation";

CREATE INDEX idx_breakfast_rotation_position ON breakfast_rotation(position);

-- ── breakfast_suggestions ─────────────────────────────────────────
CREATE TABLE breakfast_suggestions_0009 (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  suggested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  outcome      TEXT CHECK (outcome IS NULL OR outcome IN ('accepted', 'dismissed'))
                                          
);

INSERT INTO breakfast_suggestions_0009 ("id", "recipe_id", "suggested_at", "outcome")
SELECT "id", "recipe_id", "suggested_at", "outcome" FROM "breakfast_suggestions";

DROP TABLE "breakfast_suggestions";
ALTER TABLE breakfast_suggestions_0009 RENAME TO "breakfast_suggestions";

CREATE INDEX idx_breakfast_suggestions_suggested_at ON breakfast_suggestions(suggested_at);

-- Nothing references it any more.
DROP TABLE recipes_legacy_0009;

CREATE UNIQUE INDEX idx_recipes_notion_page_id ON recipes(notion_page_id)
  WHERE notion_page_id IS NOT NULL;
CREATE INDEX idx_recipes_is_component ON recipes(is_component);
CREATE INDEX idx_recipes_parent_recipe_id ON recipes(parent_recipe_id);
CREATE INDEX idx_recipes_meal_type ON recipes(meal_type);

-- ── ingredient_text_rules: the 'split' action ─────────────────────────
CREATE TABLE ingredient_text_rules_0009 (
  normalized_text TEXT PRIMARY KEY, 
  sample_text     TEXT NOT NULL,    

  action          TEXT NOT NULL CHECK (action IN ('link', 'never_purchase', 'split')),
  ingredient_id   INTEGER REFERENCES ingredients(id), 
  ingredient_ids  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(ingredient_ids)),


  linked_row_ids  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(linked_row_ids)),
                  
                  
                  

  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
                  
                  
                  
                  
                  

  CHECK (action <> 'link' OR ingredient_id IS NOT NULL)
);

INSERT INTO ingredient_text_rules_0009 ("normalized_text", "sample_text", "action", "ingredient_id", "linked_row_ids", "created_at", "updated_at")
SELECT "normalized_text", "sample_text", "action", "ingredient_id", "linked_row_ids", "created_at", "updated_at" FROM ingredient_text_rules;

DROP TABLE ingredient_text_rules;
ALTER TABLE ingredient_text_rules_0009 RENAME TO ingredient_text_rules;

CREATE INDEX idx_ingredient_text_rules_ingredient_id ON ingredient_text_rules(ingredient_id);

-- ── Recreate the four triggers dropped at the top, verbatim ───────────
CREATE TRIGGER trg_recipes_updated_at
AFTER UPDATE ON recipes
FOR EACH ROW
BEGIN
  UPDATE recipes SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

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
