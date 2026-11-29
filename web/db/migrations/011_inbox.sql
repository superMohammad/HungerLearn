-- Inbox for every account (plan docs/plans/2026-11-30-inbox.md). Additive and re-runnable: the app now writes
-- recipient_account_id, kind and payload; learner_id stays (nullable) for one release so a revert still works.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_account_id UUID REFERENCES accounts(account_id);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS kind TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE notifications ALTER COLUMN learner_id DROP NOT NULL;
ALTER TABLE notifications ALTER COLUMN document_id DROP NOT NULL;
ALTER TABLE notifications ALTER COLUMN version_id DROP NOT NULL;
ALTER TABLE notifications ALTER COLUMN message SET DEFAULT '';

-- Rows written before the inbox: procedure updates sent to learners (stage 6).
UPDATE notifications n
SET recipient_account_id = a.account_id
FROM accounts a
WHERE n.recipient_account_id IS NULL AND a.learner_id = n.learner_id;

-- The procedure is not recorded on these rows; the inbox then links to the document's training list.
UPDATE notifications
SET kind = 'procedure_updated',
    payload = jsonb_build_object('document_id', document_id, 'version_id', version_id, 'procedure_key', NULL)
WHERE kind IS NULL;

ALTER TABLE notifications ALTER COLUMN kind SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_kind_check') THEN
        ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('procedure_updated'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (recipient_account_id, created_at DESC);
