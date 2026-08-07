-- Corrects migration 0005, per Sebastian's review of the list it flagged.
--
-- 0005 widened the D6 `solo_lunch_only` pork rule from 6 ingredients to 12,
-- after an audit found six pork-containing ingredients with no rule attached.
-- That audit was correct about the *ingredients* but wrong about the
-- *household's* rule: only the chorizos actually need excluding from shared
-- dinners. Spam, Pepperoni, Salami and Dominican Salami are removed here.
--
-- Kept from 0005:
--     Mexican Chorizo (Ground) · Spanish Chorizo (Cured)
--
-- Removed (0005 added them; this migration takes them back out):
--     Spam · Pepperoni · Salami · Dominican Salami
--
-- Written as a new migration rather than an edit to 0005, which is already
-- applied locally and remotely. Deleting only the rows 0005 introduced —
-- matched by its own `note` text — so Phase 1's original hand-verified six
-- (Pork Shoulder, Ground Pork, Bacon Fat, Ham, Pork Sausage, Bacon) are
-- untouched no matter what else has been added since.
--
-- Effect on the recommender: the affected recipes become proposable for
-- dinner again. Nothing else changes — enforcement itself is unchanged, this
-- is purely the rule's membership. See workers/api/src/pick/constraints.ts.

DELETE FROM household_rules
 WHERE rule_type = 'solo_lunch_only'
   AND note LIKE 'D6 pork rule — added in Phase 3%'
   AND ingredient_id IN (
     SELECT id FROM ingredients
      WHERE name IN ('Spam', 'Pepperoni', 'Salami', 'Dominican Salami')
   );
