# English names at sign-up, optional Arabic name; no ready-made accounts on the sign-in page

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** High-risk. It touches `web/src/lib/accounts.ts`, `web/src/lib/session.ts` and a migration (`web/db/migrations/005_bilingual_names.sql`). It is stacked on `feat/light-ui` (W5 PR 1).

## Problem

Mohammad, 2026-11-29: "it must be asking for english names as mandatory and arabic optional when signing up. and use english one as primary. Also remove the ready accounts to use at all from the UI and make us to sign up by ourselves."

Today:
- Sign-up asks for one free-text name.
- The sign-in page lists every seeded account. To fill the form in one tap, it ships the shared `DEMO_PASSWORD` to every visitor's browser, which is a credential leak on any deployed copy.

## Change

- **Sign-up:**
  - "Name in English" is required: Latin letters, spaces, `.`, `'` and `-`, 2–80 characters.
  - "Name in Arabic" is optional: Arabic letters and spaces, 2–80 characters. Empty means none.
  - Validation is in the pure `web/src/lib/names.ts`, and errors are dictionary keys (`nameEnglish`, `nameArabic`, `nameLong`).
- **Storage (migration 005, additive):**
  - The English name stays in `learners.name` / `accounts.display_name`, so the readiness view, scoreboard and admin lists show English with no view change.
  - New nullable `learners.name_ar` / `accounts.display_name_ar` columns, each with a length check.
- **Display:** `nameFor(name, lang)` returns the English name, except that the Arabic UI shows the Arabic name when one was given. It is used in the header and the learner greeting.
- **Sign-in page:**
  - The demo-account list and its quick fill are removed.
  - `DEMO_PASSWORD` is no longer read by the web app at all (removed from `serverEnv`).
  - The seeded accounts still exist for `verify-app`, the e2e tests and the admin's own sign-in.
- **Seed:** the demo personas get English names plus their existing Arabic names, and `pnpm db:seed` writes both.
- **Single source for a learner's name:** the session reads a learner's names from `learners`, and only an admin's from `accounts`. Sign-up writes the same names to both rows, in one transaction.
- **Readiness questions (F06):** `readiness_v.name` now holds English names. The text-to-SQL prompt (`readiness.ts`, `ask-v2`) says so, and tells the model to transliterate an Arabic name in a question («فهد» → `name ILIKE '%fahad%'`). The view and its grants are unchanged: exposing `name_ar` there would be a separate change to `readiness_v`.
- **Duplicate email race:** two sign-ups racing for one email now get the "email taken" field error (Postgres `23505` on `accounts_email_key`) instead of a server error.

## Threat model

| Threat | Mitigation | Check |
|---|---|---|
| The shared demo password leaks to anonymous visitors | It is no longer rendered or sent. The sign-in page has no account list. | e2e F02: the `/signin` HTML contains neither the password nor any `@hungerlearn.test` address. |
| Account enumeration through the demo list | The list is gone. Sign-in errors still don't say which part was wrong. | e2e F02 (wrong password row, unchanged). |
| Stored XSS through a name | Names are rendered as React text, never as HTML. Both names are validated against strict letter sets. | Unit tests in `names.test.ts`. |
| Bad data in the new columns | `CHECK` constraints on length. The app validates the letter sets before any write. | Migration and unit tests. |
| The migration breaks existing rows | Additive nullable columns with `IF NOT EXISTS`. There are no grant changes, and `hl_readonly` / `readiness_v` are untouched. | `pnpm db:migrate` re-run on the dev DB. |

Existing self-signed accounts keep whatever name they typed (some are Arabic) in the English field. They are throwaway verify accounts.

## Verification

- Unit tests written first: `names.test.ts` (English required and Latin only, Arabic optional and Arabic only, `nameFor`) and `demo-personas.test.ts` (every seeded name passes the sign-up rules).
- `node scripts/check.mjs web` passes.
- `verify-app F01 F02 F06` in AR and EN (F06 because the readiness prompt changed), with new rows:
  - the sign-in page sends no account list and no password;
  - an Arabic-only English name is refused inline, and the form keeps the value;
  - sign-up with both names lands on `/learn`, the English UI greets with the English name and the Arabic UI with the Arabic one.
- Screenshots of sign-in and sign-up in AR and EN.
- `/security-review` and a fresh `reviewer` pass.

## Rollback

- **Code:** revert the PR.
- **Data:** the down script `ALTER TABLE learners DROP COLUMN IF EXISTS name_ar; ALTER TABLE accounts DROP COLUMN IF EXISTS display_name_ar;` is safe, because no other code reads those columns.
- The demo list returns with the revert.
