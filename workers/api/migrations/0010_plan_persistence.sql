-- Session 10 — the meal pool stops expiring on a calendar timer, and the
-- two find-or-create races that duplicated its rows are closed.
--
-- Background (docs/PROGRESS.md, "Session 10"): `getOrCreateCurrentPlan`
-- resolved the plan by `start_date = ISO-Monday of the UTC week containing
-- now`. A plan built on Sunday 2026-09-13 therefore landed in the OUTGOING
-- week and became unreachable at 2026-09-14T00:00Z — 8pm local, three
-- hours after the shopping trip — taking Home, the 205-item grocery list
-- and its 24 checked-off items with it, with no UI able to reach the old
-- key. The lookup now returns the most recent plan instead; see
-- src/grocery/plan-lookup.ts's header for why the boundary was deleted
-- rather than moved.
--
-- This migration does the data half of that change:
--
-- (a) Drop the duplicate `meal_plans` rows. `getOrCreateCurrentPlan` was a
--     non-atomic SELECT-then-INSERT and `meal_plans` carries no uniqueness
--     of any kind, so a cold launch (Home + Grocery + Pick firing
--     concurrently) created two or three rows for the same week. Every
--     week in production held duplicates: 2, 4, 6, 8, 9, 11 and 12 here,
--     plus 14-18 already removed by hand during the 2026-09-14 recovery.
--     Selected by emptiness, never by id — a row is dropped only if it has
--     no entries AND no grocery items, so this cannot touch real data even
--     if the local mirror has drifted from production (it has before; see
--     CLAUDE.md).
--
--     Under the new "most recent plan wins" rule these empties are not
--     merely untidy, they are actively harmful: an empty duplicate created
--     after the real plan would outrank it and present as data loss all
--     over again.
--
-- (b) A partial unique index making "at most one active grocery list per
--     plan" a real invariant rather than an assumption. `getOrCreateActive
--     List` raced the same way and plan 16 ended up holding two; a rebuild
--     writing into one while reads returned the other is silent list loss.
--     Partial (`WHERE completed_at IS NULL`) so `grocery.complete_trip`
--     can still be followed by a fresh list for the same plan, which is
--     the normal shop-again flow.
--
--     Verified zero violations on production before writing this. The
--     companion `INSERT ... WHERE NOT EXISTS` in plan-lookup.ts means the
--     index is a backstop, not the primary mechanism.
--
-- No table rebuild anywhere here — deletes and one CREATE INDEX — so
-- migration 0009's careful parent-and-nine-children ordering is not needed
-- and `PRAGMA foreign_keys = OFF` (a no-op on D1 regardless, see
-- CLAUDE.md) is not used. Deletes are ordered child-first by hand instead:
-- grocery_lists has no ON DELETE CASCADE from meal_plans.

-- ── (a) empty duplicate plans ──────────────────────────────────────────
-- Their grocery_lists first: meal_plans -> grocery_lists is a plain
-- REFERENCES with no cascade, unlike meal_plan_entries.
DELETE FROM grocery_lists
 WHERE plan_id IN (
   SELECT mp.id FROM meal_plans mp
    WHERE NOT EXISTS (SELECT 1 FROM meal_plan_entries e WHERE e.plan_id = mp.id)
      AND NOT EXISTS (
        SELECT 1 FROM grocery_items i
          JOIN grocery_lists g ON g.id = i.list_id
         WHERE g.plan_id = mp.id
      )
      -- Never the newest row: if every plan happens to be empty, one has
      -- to survive as the current pool rather than being recreated blank.
      AND mp.id <> (SELECT MAX(id) FROM meal_plans)
 );

DELETE FROM meal_plans
 WHERE NOT EXISTS (SELECT 1 FROM meal_plan_entries e WHERE e.plan_id = meal_plans.id)
   AND NOT EXISTS (SELECT 1 FROM grocery_lists g WHERE g.plan_id = meal_plans.id)
   AND id <> (SELECT MAX(id) FROM meal_plans);

-- ── (b) at most one active list per plan ───────────────────────────────
CREATE UNIQUE INDEX idx_grocery_lists_one_active_per_plan
    ON grocery_lists(plan_id) WHERE completed_at IS NULL;
