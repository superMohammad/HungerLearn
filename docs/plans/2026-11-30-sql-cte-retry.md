# Readiness questions: CTEs, one retry, no raw ids

**Risk tier:** High-risk (text-to-SQL: `web/src/lib/sql-guard.ts`, `web/src/lib/readiness.ts`).
**Author:** Mohammad (plan step 1.3 of the 29 Nov end-to-end plan; written by Claude Code).
**Approved:** pending (@superMohammad)

## Problem

In the 29 Nov test the admin's Arabic questions failed when the model wrote a CTE ("WITH … AS") or a nested
aggregate: the static guard refused every CTE name as a foreign table, and a database error ended the answer.
Answers also showed raw ids (`procedure_key`).

## Decision

- **Guard:** `cteNames` reads the leading `WITH [RECURSIVE] name [(cols)] AS [NOT] [MATERIALIZED] (…)` list with
  balanced parentheses (string literals skipped). Those names may be read from; every other `FROM`/`JOIN` target
  must still be `readiness_v`, inside the CTE bodies too. Unreadable or unbalanced WITH clauses are refused.
- **Retry:** when running the first draft fails (database error, or the guard refusing it), the model gets one
  more call with the question, its SQL and the error (`askRetryPrompt`). A second failure is raised as before.
- **No raw ids:** the prompt asks for titles, names and branches, never `learner_id`/`document_id`/`procedure_key`;
  a result column holding any uuid-shaped value is hidden (`visibleColumns`). Step 1.6 removes ids from the view.
- **Columns:** taken from the result's column list, so an empty answer still shows its headers.

## Threat model

- **A CTE that reads another table:** the body is scanned like the rest (`WITH x AS (SELECT * FROM learners)` is
  refused for `learners`); write statements inside a CTE hit the forbidden-keyword check.
- **A fake CTE name to whitelist a table:** only names in the leading WITH list, parsed with balanced
  parentheses, count; a CTE named like a real table shadows it, so the query still reads the CTE body.
- **The retry as a second chance to escape:** the retried SQL passes the same guard and runs as `hl_readonly` in a
  READ ONLY transaction; the role can read only `readiness_v` (unchanged grants).
- **Error text echoed to the model:** it contains only the database's message about the model's own query, on a
  role that can see only `readiness_v`.

## Files

`web/src/lib/sql-guard.ts`, `web/src/lib/readiness.ts`, `web/src/lib/logic.test.ts`,
`web/db/tests/ai-call-scope.test.ts`, `docs/feature-map.md` (F06).

## Verification

- Unit: CTEs pass; a CTE over another table, a join to another table, a write CTE and an undefined name fail;
  the existing denials hold; uuid columns are hidden; the retry prompt carries the SQL and the error.
- DB: a refused first query is retried once and the CTE runs as `hl_readonly` (two logged calls, not more).
- `node scripts/check.mjs`; `node scripts/verify-app.mjs F06` (AR, EN).

## Risks and rollback

No migration and no grant change. Revert the PR to restore the old guard (no CTEs, no retry).
