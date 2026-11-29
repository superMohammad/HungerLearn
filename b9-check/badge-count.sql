-- B9: the learner's badge count exactly as /learn computes it (learnerProgress + badgesFor):
-- procedures of the current upload with published training for the learner's role; a badge = mastery state 'mastered'.
-- Usage: psql "$DATABASE_URL" -v learner="'HL-103'" -f badge-count.sql
SELECT count(*) FILTER (WHERE m.state = 'mastered') AS badges,
       count(*)                                      AS total
FROM hl_documents d
JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
LEFT JOIN mastery m ON m.learner_id = :learner AND m.document_id = d.document_id AND m.procedure_key = p.procedure_key
WHERE d.role = (SELECT role FROM learners WHERE learner_id = :learner)
  AND EXISTS (SELECT 1 FROM training_items i WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                AND i.procedure_key = p.procedure_key AND i.status = 'published');

-- Per procedure: which ones carry a badge, and the version the mastery row is at.
SELECT d.document_id, d.current_version_id, p.procedure_key, p.title,
       coalesce(m.state, 'not_started') AS state, m.version_id AS mastery_version,
       (m.state = 'mastered') IS TRUE   AS badge
FROM hl_documents d
JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
LEFT JOIN mastery m ON m.learner_id = :learner AND m.document_id = d.document_id AND m.procedure_key = p.procedure_key
WHERE d.role = (SELECT role FROM learners WHERE learner_id = :learner)
  AND EXISTS (SELECT 1 FROM training_items i WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                AND i.procedure_key = p.procedure_key AND i.status = 'published')
ORDER BY d.created_at, p.ordinal;
