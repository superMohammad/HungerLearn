-- A lesson video that cannot be made yet is "waiting" with a reason, never "failed" (plan step 1.2,
-- docs/plans/2026-11-30-video-waiting.md). Additive and re-runnable.
ALTER TABLE lesson_videos ADD COLUMN IF NOT EXISTS wait_reason TEXT;
ALTER TABLE lesson_videos ADD COLUMN IF NOT EXISTS missing_clips TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE lesson_videos DROP CONSTRAINT IF EXISTS lesson_videos_status_check;
ALTER TABLE lesson_videos ADD CONSTRAINT lesson_videos_status_check CHECK (status IN ('queued', 'rendering', 'ready', 'failed', 'waiting'));
-- A reason exactly when waiting, and only a known one.
ALTER TABLE lesson_videos DROP CONSTRAINT IF EXISTS lesson_videos_wait_reason_check;
ALTER TABLE lesson_videos ADD CONSTRAINT lesson_videos_wait_reason_check
    CHECK (wait_reason IS NULL OR wait_reason IN ('clips_missing', 'no_visuals'));
ALTER TABLE lesson_videos DROP CONSTRAINT IF EXISTS lesson_videos_waiting_has_reason;
ALTER TABLE lesson_videos ADD CONSTRAINT lesson_videos_waiting_has_reason CHECK ((status = 'waiting') = (wait_reason IS NOT NULL));

-- The admin inbox gets one message per document version with lessons waiting.
-- Widen only when this kind is missing: migrate.mts re-runs every file, and a re-run must not narrow the check a
-- later migration widened.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_kind_check' AND conrelid = 'notifications'::regclass
                   AND pg_get_constraintdef(oid) LIKE '%''videos_waiting''%') THEN
        ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
        ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('procedure_updated', 'videos_waiting'));
    END IF;
END $$;

-- Videos stored as "failed" only because their clips were not filmed yet (the old renderNow wrote this exact text)
-- become "waiting", with the clip files it listed.
UPDATE lesson_videos
SET status = 'waiting', wait_reason = 'clips_missing',
    missing_clips = string_to_array(substring(error FROM '^بانتظار المقاطع في media/clips \(انظر CLIP-REQUESTS.md\): (.*)$'), '، '),
    error = ''
WHERE status = 'failed' AND error LIKE 'بانتظار المقاطع في media/clips (انظر CLIP-REQUESTS.md): %';
