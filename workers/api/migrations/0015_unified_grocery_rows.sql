-- Phase 1: Collapse grocery list to 1 ingredient = 1 row (C-1 safe).
--
-- 1. Additive column on grocery_items (NO table rebuild per C-1, because
--    PRAGMA foreign_keys = OFF is a no-op on D1 and grocery_item_sources
--    references grocery_items with ON DELETE CASCADE).
ALTER TABLE grocery_items
  ADD COLUMN quantities_json TEXT
  CHECK (quantities_json IS NULL OR json_valid(quantities_json));

-- 2. Rebuild grocery_item_sources (safe leaf table — nothing references it)
--    to remove UNIQUE (grocery_item_id, recipe_id), allowing one unified
--    grocery_items row to hold multiple unit-distinct contributions from
--    the same recipe (e.g., 3 cloves + 1 tbsp from one recipe).
CREATE TABLE grocery_item_sources_new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  grocery_item_id INTEGER NOT NULL REFERENCES grocery_items(id) ON DELETE CASCADE,
  recipe_id       INTEGER NOT NULL REFERENCES recipes(id),
  amount          NUMERIC,
  unit            TEXT,
  assigned_date   TEXT
);

INSERT INTO grocery_item_sources_new (id, grocery_item_id, recipe_id, amount, unit, assigned_date)
SELECT id, grocery_item_id, recipe_id, amount, unit, assigned_date
  FROM grocery_item_sources;

DROP TABLE grocery_item_sources;
ALTER TABLE grocery_item_sources_new RENAME TO grocery_item_sources;

CREATE INDEX idx_grocery_item_sources_grocery_item_id
  ON grocery_item_sources(grocery_item_id);
CREATE INDEX idx_grocery_item_sources_item_recipe
  ON grocery_item_sources(grocery_item_id, recipe_id);
