-- T-230: Murph's phone line, clearer. Additive only.
--
-- phone_lines gains:
--   rules_json   which calls Murph takes, as the business chose them: { path: keep|own, takes: [...], custom: { from, to } | null }
--                (phone-rules.ts). The old `mode` column stays, kept to the nearest of its five values for anyone reading the table.
--   trial        the business got the number without a paid plan (a free account): it is released before its next
--                monthly charge unless a plan is chosen by then
--   from_pool    the number was one we already held (not bought for this business): when the business lets it go it goes
--                back to the pool instead of being given up
--   assigned_at  when the business got the number (its monthly charge falls on this day of the month when it was bought for it)
--
-- TO GO BACK:
--   ALTER TABLE phone_lines DROP COLUMN IF EXISTS rules_json, DROP COLUMN IF EXISTS trial,
--     DROP COLUMN IF EXISTS from_pool, DROP COLUMN IF EXISTS assigned_at;

ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS rules_json JSONB;
ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS trial BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS from_pool BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
UPDATE phone_lines SET assigned_at = created_at WHERE assigned_at IS NULL;
ALTER TABLE phone_lines ALTER COLUMN assigned_at SET DEFAULT now();
ALTER TABLE phone_lines ALTER COLUMN assigned_at SET NOT NULL;
