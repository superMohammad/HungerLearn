-- Supervisor accounts, their groups and invites (plan docs/plans/2026-11-30-supervisor-accounts.md). Additive and
-- re-runnable. A supervisor account has no learner profile; its name lives on the account, like the admin's.
-- Widen only when 'supervisor' is missing, so a re-run never narrows a check a later migration widened.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_kind_check' AND conrelid = 'accounts'::regclass
                   AND pg_get_constraintdef(oid) LIKE '%''supervisor''%') THEN
        ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_kind_check;
        ALTER TABLE accounts ADD CONSTRAINT accounts_kind_check CHECK (kind IN ('admin', 'learner', 'supervisor'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS supervisor_groups (
    group_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supervisor_account_id UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    name                  TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    role                  TEXT NOT NULL CHECK (role IN ('courier', 'employee', 'partner')),
    branch                TEXT NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supervisor_groups_owner_idx ON supervisor_groups (supervisor_account_id);

-- One group per employee: joining another group moves the learner.
CREATE TABLE IF NOT EXISTS group_members (
    group_id   UUID NOT NULL REFERENCES supervisor_groups(group_id) ON DELETE CASCADE,
    learner_id TEXT NOT NULL UNIQUE REFERENCES learners(learner_id) ON DELETE CASCADE,
    joined_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_id, learner_id)
);

-- A link invite stores only the SHA-256 of its token; a personal invite (for_learner_id) has no token and is
-- accepted from the learner's inbox. Role and branch are the group's, copied when the invite is made.
CREATE TABLE IF NOT EXISTS invites (
    invite_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash     TEXT UNIQUE,
    group_id       UUID NOT NULL REFERENCES supervisor_groups(group_id) ON DELETE CASCADE,
    role           TEXT NOT NULL CHECK (role IN ('courier', 'employee', 'partner')),
    branch         TEXT NOT NULL,
    max_uses       INT NOT NULL CHECK (max_uses BETWEEN 1 AND 200),
    uses           INT NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
    expires_at     TIMESTAMPTZ NOT NULL,
    for_learner_id TEXT REFERENCES learners(learner_id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT invites_link_or_personal CHECK ((token_hash IS NULL) = (for_learner_id IS NOT NULL)),
    CONSTRAINT invites_personal_single_use CHECK (for_learner_id IS NULL OR max_uses = 1)
);
CREATE INDEX IF NOT EXISTS invites_group_idx ON invites (group_id);

-- Widen only when this kind is missing: migrate.mts re-runs every file, and a re-run must not narrow the check a
-- later migration widened.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_kind_check' AND conrelid = 'notifications'::regclass
                   AND pg_get_constraintdef(oid) LIKE '%''group_invite''%') THEN
        ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
        ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('procedure_updated', 'videos_waiting', 'group_invite'));
    END IF;
END $$;
