-- Nutrition baseline (Expansion §3.4, D-36). Columns on `ingredients`
-- rather than a 1:1 side table, deliberately:
--  1. A side table is a sixth thing every ingredient-creating op must
--     remember to write (cf. the pantry_state lesson in AGENTS.md).
--  2. The merge (D-27/D-28) repoints every REFERENCING table. Columns
--     ride along with the row and need one explicit coalesce rule instead.
-- All nullable: NULL means "unknown", never zero.
ALTER TABLE ingredients ADD COLUMN kcal_per_100g      REAL CHECK (kcal_per_100g      IS NULL OR kcal_per_100g      >= 0);
ALTER TABLE ingredients ADD COLUMN protein_g_per_100g REAL CHECK (protein_g_per_100g IS NULL OR protein_g_per_100g >= 0);
ALTER TABLE ingredients ADD COLUMN carbs_g_per_100g   REAL CHECK (carbs_g_per_100g   IS NULL OR carbs_g_per_100g   >= 0);
ALTER TABLE ingredients ADD COLUMN fat_g_per_100g     REAL CHECK (fat_g_per_100g     IS NULL OR fat_g_per_100g     >= 0);
ALTER TABLE ingredients ADD COLUMN fiber_g_per_100g   REAL CHECK (fiber_g_per_100g   IS NULL OR fiber_g_per_100g   >= 0);
ALTER TABLE ingredients ADD COLUMN nutrition_source   TEXT CHECK (nutrition_source IS NULL OR nutrition_source IN ('usda_fdc', 'manual', 'label'));
ALTER TABLE ingredients ADD COLUMN nutrition_fdc_id   INTEGER;   -- provenance for re-review
ALTER TABLE ingredients ADD COLUMN nutrition_updated_at TEXT;

-- Gram weights for non-mass units, used ONLY by nutrition math (D-39).
-- Never read by grocery/aggregate.ts, the scaler, or any display path.
CREATE TABLE ingredient_unit_weights (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id   INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  unit            TEXT NOT NULL,          -- canonical unit from shared/units.ts: 'cup', 'clove', 'piece'...
  grams_per_unit  REAL NOT NULL CHECK (grams_per_unit > 0),
  source          TEXT NOT NULL CHECK (source IN ('usda_fdc', 'manual')),
  note            TEXT,                   -- e.g. FDC portion description "1 cup, chopped"
  updated_at      TEXT NOT NULL,
  UNIQUE (ingredient_id, unit)
);
CREATE INDEX idx_ingredient_unit_weights_ingredient ON ingredient_unit_weights(ingredient_id);
