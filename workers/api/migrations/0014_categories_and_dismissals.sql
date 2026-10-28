-- Post-Expansion polish: category consolidation and duplicate dismissals
-- Streamline pantry categories from 15 legacy Notion categories to 11 concise categories:
UPDATE ingredients SET ingredient_type = 'Bakery' WHERE ingredient_type = 'Bread/Baked Good';
UPDATE ingredients SET ingredient_type = 'Flavors' WHERE ingredient_type IN ('Condiment/Sauce', 'Fat/Oil');
UPDATE ingredients SET ingredient_type = 'Store' WHERE ingredient_type = 'Prepared/Frozen Food';
UPDATE ingredients SET ingredient_type = 'Dairy' WHERE ingredient_type = 'Dairy/Cheese';
UPDATE ingredients SET ingredient_type = 'Starch' WHERE ingredient_type = 'Starch/Grain';
UPDATE ingredients SET ingredient_type = 'Spices' WHERE ingredient_type IN ('Spices/Seasoning', 'Sweeteners/Leaveners', 'Sweeteners/Leveners');
UPDATE ingredients SET ingredient_type = 'Protein' WHERE ingredient_type IN ('Egg', 'Legume', 'Legumes');

-- Duplicate dismissals: remember user calls to "Keep both (Not a duplicate)"
CREATE TABLE IF NOT EXISTS ingredient_duplicate_dismissals (
  ingredient_a_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  ingredient_b_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  dismissed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (ingredient_a_id, ingredient_b_id),
  CHECK (ingredient_a_id < ingredient_b_id)
);

