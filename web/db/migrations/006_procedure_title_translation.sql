-- 006: each procedure's title in the other UI language (Arabic document → English title, English → Arabic), so a
-- learner or admin using the other language can read what the procedure is about. The original title stays the
-- source of truth; the translation is shown under it. Written once per procedure by one LLM call per document
-- version (pipeline step "translate"); carried over unchanged with the procedure on a new version.
-- Idempotent and additive: NULL means "not translated yet" (scripts/translate-titles.mts backfills).
-- No grant changes: hl_readonly still sees only readiness_v.
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS title_translation TEXT CHECK (title_translation IS NULL OR length(title_translation) BETWEEN 2 AND 120);
