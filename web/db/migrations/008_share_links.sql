-- 008: share one published lesson by link (W7 part 2, design note docs/plans/2026-11-29-sessions-sharing-knowledge.md).
-- An admin creates a link for one lesson; anyone with the URL /s/<token> sees that lesson only, until it expires or
-- is revoked. Like `sessions` (002), only the SHA-256 of the token is stored, so a database leak gives no working link.
-- Idempotent and additive (one new table). No grant changes: hl_readonly still sees only readiness_v.
CREATE TABLE IF NOT EXISTS share_links (
    token_hash  TEXT PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    item_id     UUID NOT NULL REFERENCES training_items(id),
    created_by  TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    view_count  INTEGER NOT NULL DEFAULT 0 CHECK (view_count >= 0),
    -- At most 30 days, and never already expired when created.
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 days')
);
CREATE INDEX IF NOT EXISTS ix_share_links_item ON share_links (item_id);
