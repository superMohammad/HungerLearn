# Readiness questions: CTEs, one retry, no raw ids

**Risk tier:** High-risk (text-to-SQL: `web/src/lib/sql-guard.ts`, `web/src/lib/readiness.ts`).
**Author:** Mohammad (plan step 1.3 of the 29 Nov end-to-end plan; written by Claude Code).
**Approved:** pending (@superMohammad)

## Problem

In the 29 Nov test the admin's Arabic questions failed when the model wrote a CTE ("WITH … AS") or a nested
aggregate: the static guard refused every CTE name as a foreign table, and a database error ended the answer.
Answers also showed raw ids (`procedure_key`).

## Decision

- **Guard:** `splitWith` reads the leading `WITH [RECURSIVE] name [(cols)] AS [NOT] [MATERIALIZED] (…)` list with
  balanced parentheses (string literals skipped). Scope follows Postgres: a CTE body may read `readiness_v` and the
  CTEs defined before it (itself too under RECURSIVE); the main query may read `readiness_v` and every CTE. Any
  other `FROM`/`JOIN` target is refused. Comments (`--`, `/*`), dollar quotes, `E''` strings and quoted identifiers
  inside the WITH list are refused, so no text can hide from the scanner; quoted aliases stay allowed in the main
  query (Arabic column names). Unreadable or unbalanced WITH clauses are refused.
- **Retry:** only what the model can correct is retried once: the guard's refusal (`RejectedSqlError`) or a database
  error about the query (SQLSTATE 42 except 42501, 22, 21). The model gets the question, its SQL and the reason with
  every quoted value removed (`redactDbError`), so no learner data reaches the model. Connection, timeout,
  permission and configuration errors are raised at once; a second failure is raised with the first as its cause.
- **No raw ids:** the prompt asks for titles, names and branches, never `learner_id`/`document_id`/`procedure_key`;
  a result column holding any uuid-shaped value is hidden (`visibleColumns`). Step 1.6 removes ids from the view.
- **Columns:** taken from the result's column list, so an empty answer still shows its headers; rows are read
  positionally, so two columns with the same name keep their own values. Id-named columns (`…_id`, `…_key`) are
  hidden as well as uuid-valued ones.
- **Not done:** wrapping the answer in an outer `LIMIT` (it would not keep an inner ORDER BY reliably); a runaway
  recursive CTE is bounded by `hl_readonly`'s 3 s statement timeout.

## Threat model

- **A CTE that reads another table:** the body is scanned like the rest (`WITH x AS (SELECT * FROM learners)` is
  refused for `learners`); write statements inside a CTE hit the forbidden-keyword check.
- **A fake CTE name to whitelist a table:** only names in the leading WITH list count, and only where Postgres
  would resolve them to the CTE (`WITH accounts AS (SELECT * FROM accounts)` and forward references are refused).
  Comments and quoting that could make the scanner see a different WITH list than Postgres are refused.
- **Known gaps the role closes:** the table scan does not see comma joins (`FROM readiness_v, learners`) or
  `TABLE x`; as before this change, `hl_readonly` answers them with permission denied (tested, and not retried).
- **The retry as a second chance to escape:** the retried SQL passes the same guard and runs as `hl_readonly` in a
  READ ONLY transaction; the role can read only `readiness_v` (unchanged grants).
- **Error text echoed to the model:** quoted values are removed first, so a learner name in a cast error never
  reaches the LLM endpoint (tested).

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
