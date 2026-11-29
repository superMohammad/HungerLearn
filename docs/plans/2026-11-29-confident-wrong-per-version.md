# W7b · Confident-and-wrong counts the current version's first answers

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** High-risk. It redefines `readiness_v` (migration `web/db/migrations/010_confident_wrong_per_version.sql`), the view `hl_readonly` and the Arabic text-to-SQL read. Stacked on `feat/knowledge-base` (migration 009).

## Problem

`readiness_v.confident_wrong` counts every "sure" and wrong answer a learner ever gave on a procedure key, across all uploads and all retries:
- **Uploads:** a learner who was confidently wrong on v1 stays "at risk" after passing the revised v2 training. A supervisor can't tell current risk from history.
- **Retries:** after a "Not yet", a learner who retries and is sure and wrong again counts twice for one misunderstanding. The number grows with persistence, not with risk.

The W6 plan split this out as W7b ("`confident_wrong` per version and first attempt").

## Change

- **New definition:** `confident_wrong` is the number of the procedure's items on the **current version** whose learner's **first** answer was "sure" and wrong. The first answer is the earliest by `created_at`, then `id`, the same order as `listAttempts`.
- **Migration 010:** `CREATE OR REPLACE VIEW readiness_v` with the same columns, in the same order and with the same types. Only that expression changes. `db:migrate` re-runs every file, and 010 runs after 001, so the new definition is the one that stays.
- **Live session board:** `sessionBoard` (`web/src/lib/live-sessions.ts`) counts the same way, so the board and the readiness page agree.
- **Text-to-SQL:** the view description in `readiness.ts` (`VIEW_DOC`, prompt `ask-v3`) says what the number now means.

## Known limit

A procedure carried over unchanged to a new upload gets copies of its items with new ids, so its count starts again at 0 on that upload. That includes learners still in training. Following the copies back to the originals would need a link column (a schema change), so this is accepted for now. The badge itself carries over (`fix/carried-mastery`).

## Threat model

| Threat | Mitigation | Test |
|---|---|---|
| The migration widens what `hl_readonly` can read | `CREATE OR REPLACE VIEW` keeps the existing grant. No GRANT or REVOKE in 010. The view still reads only the tables it read before, so no new columns or rows reach the role. | DB test: `has_table_privilege('hl_readonly', …)` is true for `readiness_v` and false for `attempts`, `learners` and `accounts`. |
| The migration breaks existing rows or the view | The column list, order and types are unchanged, so `CREATE OR REPLACE` succeeds and every reader keeps working. Additive only: no table changes. | `confident-wrong.test.ts` runs `pnpm db:migrate` twice in a fresh database, then checks that 010's definition is live and that the grant is still there. |
| The new count hides real risk | A first answer that was sure and wrong still counts, on every item of the current version. Only repeats of the same item and answers on retired uploads stop counting. | DB test: a v1 answer, a retry and a second item each counted, or not, as specified. |
| The board and the readiness page disagree | Both use the same query shape: attempts on the current version, the first one per item. | DB test: board total equals the view's sum for the same learners. |

## Verification

- A DB test, written first: `db/tests/confident-wrong.test.ts`.
- `node scripts/check.mjs web` and `test:db` pass.
- `verify-app F06` and `F09` in AR and EN.
- `/security-review` and a fresh `reviewer` pass.
- Eval delta: n/a. No generator, judge or extraction change.

## Rollback

- Revert the PR, then run `pnpm db:migrate`. Migration 001's definition becomes the live one again, because 010 is gone.
- No data is changed or lost: `attempts` is untouched.
