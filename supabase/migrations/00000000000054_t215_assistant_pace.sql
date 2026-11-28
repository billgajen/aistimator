-- T-215: the assistant's speaking pace.
--
-- One column on assistant_settings, added only: 'normal' (the default, for every row that exists
-- and every new one) or 'slower'. Nothing is renamed, dropped or re-typed, and no existing row's
-- other values change. Why a migration at all: the pace is a setting each business chooses, and
-- there is no column of theirs it could honestly be kept in. Safe to run twice.
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS speaking_pace TEXT NOT NULL DEFAULT 'normal';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_settings_speaking_pace_check') THEN
    ALTER TABLE assistant_settings ADD CONSTRAINT assistant_settings_speaking_pace_check CHECK (speaking_pace IN ('normal', 'slower'));
  END IF;
END $$;

COMMENT ON COLUMN assistant_settings.speaking_pace IS 'T-215: how fast the assistant speaks: normal (calm, the default) or slower.';
