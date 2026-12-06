-- T-235: why Meta did not deliver a message. Additive only: one nullable column.
--
-- Meta can accept a message and report later, through the webhook's status, that it was not delivered
-- (code 131047: outside the 24-hour window). The webhook now keeps that code beside the status, so the
-- dashboard's test message can say why in plain words. The code only: never the number or the text.
-- Nothing else changes: the table's row security and grants already cover the new column.
--
-- TO GO BACK:
--   ALTER TABLE whatsapp_messages DROP COLUMN IF EXISTS error_code;

ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS error_code INTEGER;
