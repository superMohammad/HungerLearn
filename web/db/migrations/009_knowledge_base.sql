-- 009: team knowledge base (W7 part 3, design note docs/plans/2026-11-29-sessions-sharing-knowledge.md).
-- Learners ask questions and share tips per procedure; an admin approves or hides them, answers questions, and can
-- promote an answer as feedback for the next document version. Posts are shown only to the audience role (and
-- branch, when set), filtered in SQL. Promotion never changes training: it only shows on the document page.
-- Idempotent and additive (one new table). No grant changes: hl_readonly still sees only readiness_v.
CREATE TABLE IF NOT EXISTS kb_posts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      TEXT NOT NULL REFERENCES hl_documents(document_id),
    procedure_key    TEXT NOT NULL,
    -- A learner id (author_kind 'learner') or an admin actor such as admin:<email> (author_kind 'admin').
    author           TEXT NOT NULL,
    author_kind      TEXT NOT NULL CHECK (author_kind IN ('learner', 'admin')),
    audience_role    TEXT NOT NULL CHECK (audience_role IN ('courier', 'employee', 'partner')),
    -- NULL: the whole role; otherwise only learners of this branch.
    audience_branch  TEXT,
    kind             TEXT NOT NULL CHECK (kind IN ('question', 'tip', 'answer')),
    parent_id        UUID REFERENCES kb_posts(id),
    body             TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 3 AND 1000),
    status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'visible', 'hidden')),
    promoted         BOOLEAN NOT NULL DEFAULT false,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Only answers have a parent; only admins answer; only answers can be promoted.
    CONSTRAINT kb_posts_answer_has_parent CHECK ((kind = 'answer') = (parent_id IS NOT NULL)),
    CONSTRAINT kb_posts_answer_by_admin CHECK (kind <> 'answer' OR author_kind = 'admin'),
    CONSTRAINT kb_posts_promoted_answer_only CHECK (NOT promoted OR kind = 'answer')
);
CREATE INDEX IF NOT EXISTS ix_kb_posts_procedure ON kb_posts (document_id, procedure_key, status);
CREATE INDEX IF NOT EXISTS ix_kb_posts_parent ON kb_posts (parent_id);
CREATE INDEX IF NOT EXISTS ix_kb_posts_status ON kb_posts (status) WHERE status = 'pending';
