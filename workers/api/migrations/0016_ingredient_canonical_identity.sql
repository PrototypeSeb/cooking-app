-- Phase 2: Canonical DB identity on ingredients (C-1 safe, additive only).
--
-- NEVER rebuild `ingredients` on D1 (`PRAGMA foreign_keys = OFF` is a no-op).
-- Migration populates a collision-safe initial `canonical_key` from
-- LOWER(TRIM(name)), and `scripts/audit-ingredient-canonical-keys.ts --apply`
-- upgrades every row to the full JS `canonicalIngredientKey(name)` after
-- verifying 0 collisions.

ALTER TABLE ingredients ADD COLUMN canonical_key TEXT;

UPDATE ingredients
   SET canonical_key = LOWER(TRIM(name))
 WHERE canonical_key IS NULL;

CREATE UNIQUE INDEX idx_ingredients_canonical_key
  ON ingredients(canonical_key)
  WHERE canonical_key IS NOT NULL;

CREATE UNIQUE INDEX idx_ingredients_name_nocase
  ON ingredients(LOWER(TRIM(name)));
