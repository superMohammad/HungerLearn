-- 007: live training sessions (W7 part 1, design note docs/plans/2026-11-29-sessions-sharing-knowledge.md).
-- An admin opens a session on some procedures of one document and gets a join code; learners of that document's
-- role join with the code; the admin watches a live board; closing freezes the board into readiness_snapshot.
-- Named training_sessions so it is never confused with `sessions` (sign-in sessions, 002).
-- Idempotent and additive (new tables only). No grant changes: hl_readonly still sees only readiness_v.
CREATE TABLE IF NOT EXISTS training_sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title               TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
    document_id         TEXT NOT NULL REFERENCES hl_documents(document_id),
    procedure_keys      TEXT[] NOT NULL CHECK (cardinality(procedure_keys) BETWEEN 1 AND 50),
    -- 6 characters without look-alikes (no 0/O, 1/I/L); stored upper case, matched case-insensitively by the app.
    join_code           TEXT NOT NULL CHECK (join_code ~ '^[A-HJKMNP-Z2-9]{6}$'),
    created_by          TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    opened_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at           TIMESTAMPTZ,
    readiness_snapshot  JSONB,
    CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
    CHECK ((status = 'closed') = (readiness_snapshot IS NOT NULL))
);
-- A code is unique among open sessions only, so codes can be reused after a session closes.
CREATE UNIQUE INDEX IF NOT EXISTS ux_training_sessions_open_code ON training_sessions (join_code) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS session_members (
    session_id  UUID NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
    learner_id  TEXT NOT NULL REFERENCES learners(learner_id),
    joined_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, learner_id)
);
CREATE INDEX IF NOT EXISTS ix_session_members_learner ON session_members (learner_id);
