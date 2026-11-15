-- MANUAL PREREQUISITE, not an automatic runner migration.
-- The supplied schema lacks this column already used by S32. Depends on 009.
-- Inspect PRAGMA table_info(image_generations) FIRST. Execute ALTER only if absent.
-- One-shot ALTER: DO NOT reexecute it on installations where the column exists.
-- Does not activate inventory, backfill history or change balances.
ALTER TABLE image_generations ADD COLUMN inventory_operation_id INTEGER;
CREATE INDEX IF NOT EXISTS image_generation_operation_link ON image_generations(inventory_operation_id);