-- 004: which shots of a lesson video a hosted API made (HLMEDIA_VISUALS), so the reviewer sees them
-- before approving. Plan: docs/plans/2026-11-28-api-provider-switch.md. Idempotent: `pnpm db:migrate`
-- re-applies every file. Additive with a default, so existing rows read as "no generated shots".
-- No grant changes: hl_readonly still sees only readiness_v.
ALTER TABLE lesson_videos ADD COLUMN IF NOT EXISTS generated_shots INTEGER[] NOT NULL DEFAULT '{}';
