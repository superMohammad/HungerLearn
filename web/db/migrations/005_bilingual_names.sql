-- 005: names in two languages. The existing `learners.name` and `accounts.display_name` hold the English
-- name (required at sign-up and shown everywhere); the new columns hold an optional Arabic name that the
-- Arabic UI shows when it is set. Idempotent and additive (nullable columns): `pnpm db:migrate` re-applies
-- every file, and existing rows read as "no Arabic name". Numbered 005 because 004 is
-- 004_lesson_video_generated_shots.sql on feat/api-provider-media.
-- No grant changes: hl_readonly still sees only readiness_v, which keeps reading learners.name.
ALTER TABLE learners ADD COLUMN IF NOT EXISTS name_ar TEXT CHECK (name_ar IS NULL OR length(name_ar) BETWEEN 2 AND 80);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS display_name_ar TEXT CHECK (display_name_ar IS NULL OR length(display_name_ar) BETWEEN 2 AND 80);
