-- Phase 4 (§6.8, import & cloning) — tell a real cook time from a guessed one.
--
-- Every one of the 232 existing recipes carries a cook_time_minutes that is
-- a BUCKET MIDPOINT, not a measurement: §9.3 mapped Notion's four cook-time
-- buckets to 25 / 45 / 90 / 150, and Phase 3 measured that the library holds
-- exactly those four values plus NULL. §9.2, which would produce real
-- minutes, is still deferred (D-24) and is the named blocker for real effort
-- filtering.
--
-- Phase 4's importer produces genuinely measured minutes off a source
-- recipe. Without this column the library would immediately hold two kinds
-- of number that look identical and mean completely different things —
-- "45" as "somewhere in the 30-60 bucket" sitting next to "45" as "the
-- recipe says 45" — with nothing anywhere to distinguish them. That
-- ambiguity is cheap to prevent now and expensive to unpick over hundreds
-- of rows later, which is the same argument D-21 makes about step fields.
--
-- Values (deliberately no CHECK constraint — §5.2's enum columns are
-- unconstrained by existing convention, and SQLite's ALTER TABLE ADD COLUMN
-- has its own restrictions):
--   'bucket'   — a §9.3 midpoint standing in for a Notion bucket
--   'imported' — read off a source recipe by §6.8's importer
--   'measured' — timed in a real cook (F12's cooking log, §6.12)
--   'ai'       — produced by the §9.2 enrichment pass
-- NULL means no cook time is known at all, which stays distinct from all
-- four (11 recipes are in that state and the library filter already has an
-- explicit "unknown time" affordance for them).
--
-- No triggers here, so this applies with a plain `migrations apply --remote`
-- — Phase 1's workaround is specific to multi-statement CREATE TRIGGER
-- blocks, confirmed again by 0003 and 0004.

ALTER TABLE recipes ADD COLUMN cook_time_source TEXT;

-- Backfill honestly: a bucket midpoint is what every existing row holds.
-- Rows with no cook time at all stay NULL rather than being labelled with a
-- provenance they don't have.
UPDATE recipes SET cook_time_source = 'bucket' WHERE cook_time_minutes IS NOT NULL;

-- Deliberately NOT added: a stored "these steps still need §9.2 enrichment"
-- flag. It is exactly derivable —
--   EXISTS (SELECT 1 FROM recipe_steps WHERE recipe_id = r.id
--                                        AND duration_minutes IS NULL)
-- — and Phase 3 established the precedent that a derivable fact should be
-- derived at read time rather than stored (pantry/expiry.ts): a derived
-- answer cannot drift out of step with the rows it describes, and needs no
-- backfill or sweep to stay correct. Storing it would also immediately be
-- wrong for the 232 existing recipes, whose steps all carry NULL durations.
