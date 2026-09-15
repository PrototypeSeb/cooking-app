-- Session 11 — a planned meal's ingredient can no longer vanish silently
-- because the pantry thinks we have it.
--
-- THE BUG. §6.5 step 3 subtracts anything whose `pantry_state.status` is
-- `in_stock` without `manual_override`. That subtraction was a DELETION:
-- the line was filtered out in `buildMealDrivenLines` and never reached
-- `grocery_items` at all, so the shopper had no way whatsoever to tell
-- "we already have it" from "the app lost it".
--
-- Reported 2026-09-14 as "a couple of items in the shawarma chicken
-- component that I didn't see on my list". Traced against production:
-- Blackstone Chicken Shawarma Plate (72) requires Shawarma-Spiced Chicken
-- (204) and Tzatziki (209); both links are is_required = 1 and both were
-- in_stock = 0, so D4 resolved them correctly and chicken thigh, cumin
-- seed and olive oil did reach list 13. Turmeric, cinnamon, Greek yogurt
-- and lemon did not — all four carry `status = 'in_stock'` inherited from
-- the Notion import. 165 rows carry that flag and essentially none of them
-- have ever been audited, so the subtraction is wrong often and invisible
-- always.
--
-- THE FIX, and why it is a column rather than a `source` value. The line
-- is still computed, still carries its `grocery_item_sources` attribution
-- (so the UI can say WHICH meal wanted it), and still lands on the list —
-- flagged, and served in its own collapsed "Already in your pantry"
-- section instead of in the aisles.
--
-- `source` records where a line came from and stays accurate ('from_meal'
-- / 'from_component'); this new column records what we currently believe
-- about the pantry. Two different facts, two different columns. That split
-- is also what keeps this migration to a single ADD COLUMN: adding a fifth
-- value to `source`'s CHECK would have required a full rebuild of
-- `grocery_items` — the table holding live checked-off shopping state,
-- with `grocery_item_sources` pointing at it under ON DELETE CASCADE, on a
-- platform where `PRAGMA foreign_keys = OFF` is a no-op (CLAUDE.md, C-1)
-- and DROP TABLE on a parent therefore cascades the children away. Not a
-- risk worth taking for a boolean.
--
-- Backfill is deliberately none: every existing row was computed under the
-- old rule, where a covered line could not exist. DEFAULT 0 is already the
-- correct value for all of them, and the next rebuild computes the real
-- ones. Nothing here can lose data.
--
-- Note for whoever reads this next: `never_purchase` lines are still
-- dropped silently and that asymmetry is on purpose — see
-- `isPantryExcluded`'s docblock in src/grocery/generate.ts.

ALTER TABLE grocery_items
  ADD COLUMN pantry_covered INTEGER NOT NULL DEFAULT 0 CHECK (pantry_covered IN (0, 1));

-- The list GET partitions on this, and a rebuild reconciles covered lines
-- in their own identity namespace, so both paths filter on it per list.
CREATE INDEX idx_grocery_items_pantry_covered
    ON grocery_items(list_id, pantry_covered);
