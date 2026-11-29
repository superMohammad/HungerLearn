# B9 — Procedure badges

**Risk tier:** Enhanced
**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "please finish it by yourself then merge i approve you"; the agent wrote this line on his instruction; his approving GitHub review on #59 is the proof pr-policy checks)

## What changes

Show one badge per mastered procedure on `/learn` using the existing mastery records. The total must match the number of badges shown.

- An unchanged procedure keeps its badge after an SOP update.
- A changed procedure loses its badge while it needs a refresher.
- Passing the revised exam restores the badge.

## Verification

- The full repo check passed, including 122 web unit tests.
- All 32 database tests and 16 F05 browser checks passed.
- Yasser ran both original SOP pairs on `c24254a`. Both runs showed the badge count `0 → 2 → 1 → 1 → 2`. The on-page count, badge markers, and SQL query agreed at every step.
- Exam clicks were in English. Badge screenshots were captured in Arabic and English.
- After merging `main` (`6d017ff`: light UI, title translations, bilingual names on `/learn`), `node scripts/check.mjs` passed again (web 165 unit tests, docproc, media, scripts, `next build`, guard-diff). F05 in Arabic and English is re-run by CI's `web-e2e` job on the PR head.
- Second fresh-context review on the merged head: merge resolution correct, the count and markers come from one `badgesFor` list, no must-fix in code.

## Rollback

Revert the PR. Badges are derived from the existing mastery records.
