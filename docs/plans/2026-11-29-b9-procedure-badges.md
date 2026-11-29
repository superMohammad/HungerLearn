# B9 — Procedure badges

**Risk tier:** Enhanced
**Approval status:** Pending Yasser’s review.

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

## Rollback

Revert the PR. Badges are derived from the existing mastery records.