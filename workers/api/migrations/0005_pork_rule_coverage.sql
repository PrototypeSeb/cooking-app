-- Phase 3, found during live verification of the guided-pick recommender:
-- the D6 `solo_lunch_only` pork rule was being enforced correctly against
-- an INCOMPLETE rule set.
--
-- Phase 1 seeded 6 rows (Pork Shoulder, Ground Pork, Bacon Fat, Ham, Pork
-- Sausage, Bacon) from a hand-verified list, deliberately rejecting a name
-- regex after an earlier pass matched "Graham Crackers" as pork. That
-- caution was right, but the hand-verified list stopped at the obvious
-- names. Auditing the full 389-row master against every pork-adjacent term
-- turned up six more genuinely-pork ingredients with no rule attached:
--
--     Spam · Pepperoni · Salami · Dominican Salami ·
--     Mexican Chorizo (Ground) · Spanish Chorizo (Cured)
--
-- Until Phase 3, nothing enforced this rule at all, so the gap was
-- invisible. Now that guided pick actually filters on it, an uncovered
-- ingredient means the app can recommend, say, a pepperoni pizza as a
-- shared dinner — exactly what CLAUDE.md's non-negotiable ("Pork only in
-- lunch slots") forbids. The recipes are still fully browsable and can
-- still be planned into any slot by hand (§6.7: "any recipe can be dragged
-- into any slot"); this only constrains what the machine proposes.
--
-- Deliberately NOT added, having been checked by name and rejected:
--     Beef Sausage · Turkey Bacon · Turkey Sausage  (not pork)
--     Graham Crackers                               (the original false positive)
--
-- Reversible in one statement — delete the rows below. Kept as its own
-- migration rather than folded into 0004 so this dietary-rule change is
-- auditable on its own, separate from 0004's schema work.

INSERT INTO household_rules (rule_type, ingredient_id, scope, note)
SELECT 'solo_lunch_only', id, NULL, 'D6 pork rule — added in Phase 3 after auditing the ingredient master; see migration 0005.'
  FROM ingredients
 WHERE name IN (
   'Spam',
   'Pepperoni',
   'Salami',
   'Dominican Salami',
   'Mexican Chorizo (Ground)',
   'Spanish Chorizo (Cured)'
 )
   AND id NOT IN (SELECT ingredient_id FROM household_rules WHERE rule_type = 'solo_lunch_only' AND ingredient_id IS NOT NULL);
