-- T-220: a business's own phone number, and the record of what the assistant did on a call.
-- ADDITIVE ONLY: two nullable columns. Nothing is renamed, dropped or re-typed, and no value of any
-- existing row changes.
--
-- 1. tenants.business_phone: optional, typed by the business in Settings. When it is set it is shown
--    to that business's own customers (the confirmation of something passed on, the booking emails'
--    contact line) and given to the assistant to say when a caller asks for a number. NULL (every
--    existing business) means nothing anywhere mentions a phone, as before.
--
-- 2. assistant_calls.timeline_json: what the assistant did on a call, in order: each tool with its
--    time in the call, whether it worked, and when each card came up on the caller's screen. For the
--    platform's own admin page only. It is NOT among the columns a signed-in business may read (the
--    column grant of migration 53 lists columns by name, and this one is not added to it), like
--    cost_json.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS business_phone TEXT;
COMMENT ON COLUMN tenants.business_phone IS 'T-220: the business''s own phone number (Settings, optional). Shown to its customers and said by the assistant only when set.';

ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS timeline_json JSONB;
COMMENT ON COLUMN assistant_calls.timeline_json IS 'T-220: what the assistant did on the call (tools, times, cards). Platform admin only: not granted to authenticated.';
