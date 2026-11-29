# Translated procedure titles

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** High-risk, because it adds a migration (`web/db/migrations/006_procedure_title_translation.sql`). It is also a pipeline change: one new LLM step. It is stacked on `feat/english-names`, which holds migration 005.

## Problem

Mohammad, 2026-11-29: "why procedures doesn't translated?" … "yes add translated procedure titles".

Procedure titles are training content, extracted in the document's language. An English-UI user therefore sees only Arabic titles for an Arabic manual, and the other way round, and cannot tell what a procedure is about.

## Change

- **Column:** `procedures.title_translation` (nullable, 2–120 characters) holds the title in the other UI language: an Arabic document gets English titles, an English document gets Arabic ones. The original title stays the source of truth.
- **Generation:**
  - After a version's procedures exist, the upload pipeline runs a new visible step, `translate` ("Translating procedure titles"). It makes one LLM call per document version (`understand.translate_titles`, prompt `procedure-titles-v1`) for every procedure without a translation.
  - The answer is checked by the pure `title-translation.ts`: one title per procedure, in the target script, not empty, with no clause or procedure ids. A bad answer is retried 3 times, then the step fails visibly. The procedures and the rest of the pipeline are already stored by then.
  - On a new version, carried-over procedures keep their translation, and only new ones are translated.
- **Display:** the shared `TitleTranslation` component shows the translation under the original only when the UI language differs from the document's. It appears on the learner's procedure list, the learner procedure page and the admin document page. Quotes, lessons and questions stay in the document's language.
- **Backfill:** `pnpm titles:translate` translates the current version of every document that has no translations yet. Running it again skips titles that are already translated.

## Threat model

| Threat | Mitigation | Check |
|---|---|---|
| A wrong translation misleads a learner | The original title is always shown first. The translation is secondary, styled as a subtitle, and never used for grading or citations. | Review the screenshots, and the backfill output for the 3 v3 documents. |
| LLM output injects markup or ids, or breaks the CHECK | Rendered as React text. The checker refuses ids, wrong-script, duplicate and out-of-range answers, so they are retried. All rows are written in one transaction. | `title-translation.test.ts`. |
| A translation failure breaks uploads, or keeps learners on an old version whose items are already outdated | `translate` runs after `setCurrentVersion`, in its own pipeline job, so a failure only leaves the subtitle missing. It is shown on the document page, and re-running `pnpm titles:translate` fills it in. | DB test: a failed translation fails its own job and v2 is still current. |
| The migration breaks existing rows | One additive nullable column with a length CHECK, `IF NOT EXISTS`. No grant changes; `readiness_v` is untouched. | `pnpm db:migrate` on the dev DB, after a backup. |
| Cost | One small call per document version. | `ai_calls` purpose `understand.translate_titles`. |

## Verification

- Unit tests written first: `title-translation.test.ts` (target language, ordering, missing, extra, duplicate, empty, length 2–120 as in the CHECK, wrong script, Latin acronyms such as QR or POS allowed in Arabic, leaked ids).
- DB tests (`v2-steps.test.ts`, fake LLM):
  - carried procedures keep their translation, and only untranslated ones are sent, in one call logged against v2;
  - a failed translation still makes v2 current.
- `node scripts/check.mjs web` passes.
- The backfill on the dev DB, with local gemma4: count per document, and a spot check of the Arabic → English and English → Arabic titles.
- Screenshots of the learner list and the document page in both UI languages.
- `/security-review` and a fresh `reviewer` pass.
- Eval delta: n/a for extraction and generation quality, because no generator or judge prompt changed. The new step only adds a field.

## Rollback

- Revert the PR, then run `ALTER TABLE procedures DROP COLUMN IF EXISTS title_translation;`. No other table reads the column.
- The `translate` pipeline jobs stay in `pipeline_jobs` as history.
