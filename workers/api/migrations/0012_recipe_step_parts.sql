-- Multi-part Cook Mode (Expansion §2.2, §3.1, D-40). Additive only: no rebuild,
-- so C-1's foreign-key trap does not apply.
--
-- part_label is WRITTEN BY parseSteps, never by a UI control (X-5).
-- It comes from plain-text header lines in the step editor and from
-- schema.org HowToSection names on import. NULL = no part (single-part
-- recipe, or steps before the first header).
ALTER TABLE recipe_steps ADD COLUMN part_label TEXT
  CHECK (part_label IS NULL OR (length(part_label) BETWEEN 1 AND 40));

