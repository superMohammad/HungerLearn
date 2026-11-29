# W1 · Clear, short, translated messages in the web app

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** Enhanced. The diff is over 400 changed lines (every server action that could throw a raw error now returns a dictionary key, plus the forms that show it and their browser checks). It touches web/ and docs/feature-map.md only, and no High-risk paths.

## Problem

At the 2026-11-28 demo the judges could not follow the app's messages: wrong uploads, approval failures and pipeline errors surfaced as raw English exceptions, Zod JSON or Next's default error page.

## Scope

- **Rule:** every message a user sees is one short sentence in the UI language: what happened and what to do next. Raw technical text only inside a collapsed «تفاصيل تقنية» / "Technical details" toggle.
- **Boundaries:** `[lang]/error.tsx`, `global-error.tsx`, `[lang]/not-found.tsx`, and a `[lang]/[...rest]` catch-all so unknown URLs get the translated 404 (status 404).
- **Expected failures return dictionary keys** (`web/AGENTS.md`): upload (missing, wrong type, empty/too large, invalid fields, still processing; validated before any DB write), review (status changed, blocking flags, lesson edit, option count, missing clause), learner answer, readiness ask (length, failure). Forms use `useActionState` with an inline `role="alert"` message and a pending state.
- **Unexpected failures** are logged server-side with structured fields and shown as the generic sentence; nothing is swallowed.
- **Pipeline and video errors:** a friendly line plus the raw text in `<details>` (feature-map F03 updated).
- **Flags:** translated labels via `flagLabel`; label and note in separate elements, the note keeps `dir="auto"`.
- Pure helper `web/src/lib/user-messages.ts` with unit tests.

## Verification

- Unit tests (written first) in `web/src/lib/user-messages.test.ts`.
- `node scripts/check.mjs web` passes.
- `node scripts/verify-app.mjs F01 F02 F03 F06 F08` in Arabic and English, including the new F03 checks: a wrong file type is refused inline with the translated sentence and nothing is saved; an unknown URL shows the translated 404.
- F04/F07 need the LLM and F05 needs a disposable database (CI).
- Fresh-context `reviewer` pass with must-fix findings resolved.
- Eval delta: n/a. No prompt, model, pipeline or docproc change.

## Rollback

Revert the PR. No schema or data change.
