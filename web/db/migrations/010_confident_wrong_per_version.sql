-- W7b: readiness_v.confident_wrong counts, on the procedure's current version, the items whose learner's FIRST
-- answer was "sure" and wrong (earliest by created_at, then id, as listAttempts orders them). Answers on older
-- uploads and repeated tries of the same item no longer count. Plan: docs/plans/2026-11-29-confident-wrong-per-version.md.
-- Same columns, order and types as 001, so CREATE OR REPLACE keeps the hl_readonly grant; no GRANT or REVOKE here.
-- db:migrate re-runs every file in order, so this definition (after 001's) is the one that stays.
CREATE OR REPLACE VIEW readiness_v AS
SELECT l.learner_id, l.name, l.role, l.branch,
       p.document_id, p.procedure_key, p.title AS procedure_title,
       COALESCE(m.state, 'not_started') AS state,
       (SELECT COUNT(*) FROM training_items i
         WHERE i.document_id = p.document_id AND i.version_id = p.version_id AND i.procedure_key = p.procedure_key
           AND (SELECT a.confidence = 'sure' AND NOT a.correct FROM attempts a
                 WHERE a.item_id = i.id AND a.learner_id = l.learner_id
                 ORDER BY a.created_at, a.id LIMIT 1))::int AS confident_wrong,
       m.updated_at
FROM learners l
JOIN hl_documents d ON d.role = l.role
JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
LEFT JOIN mastery m ON m.learner_id = l.learner_id AND m.document_id = p.document_id AND m.procedure_key = p.procedure_key
WHERE EXISTS (SELECT 1 FROM training_items i
              WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                AND i.procedure_key = p.procedure_key AND i.status = 'published');
