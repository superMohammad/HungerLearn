-- W7b: readiness_v.confident_wrong counts, on the procedure's current version, the items whose learner's FIRST
-- answer was "sure" and wrong (earliest by created_at, then id, as listAttempts orders them). Answers on older
-- uploads and repeated tries of the same item no longer count. Plan: docs/plans/2026-11-29-confident-wrong-per-version.md.
-- Same columns, order and types as 001, so CREATE OR REPLACE keeps the hl_readonly grant; no GRANT or REVOKE here.
-- db:migrate re-runs every file in order, so this definition (after 001's) is the one that stays. Same shape as the
-- live session board (live-sessions.ts sessionBoard); it uses ix_attempts_learner_proc. Each attempt carries its item's
-- version, so filtering attempts on the current version equals filtering the current version's items.
CREATE OR REPLACE VIEW readiness_v AS
SELECT l.learner_id, l.name, l.role, l.branch,
       p.document_id, p.procedure_key, p.title AS procedure_title,
       COALESCE(m.state, 'not_started') AS state,
       (SELECT COUNT(*) FROM (SELECT DISTINCT ON (a.item_id) a.confidence, a.correct FROM attempts a
                               WHERE a.learner_id = l.learner_id AND a.document_id = p.document_id
                                 AND a.version_id = p.version_id AND a.procedure_key = p.procedure_key
                               ORDER BY a.item_id, a.created_at, a.id) f
         WHERE f.confidence = 'sure' AND NOT f.correct)::int AS confident_wrong,
       m.updated_at
FROM learners l
JOIN hl_documents d ON d.role = l.role
JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
LEFT JOIN mastery m ON m.learner_id = l.learner_id AND m.document_id = p.document_id AND m.procedure_key = p.procedure_key
WHERE EXISTS (SELECT 1 FROM training_items i
              WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                AND i.procedure_key = p.procedure_key AND i.status = 'published');
