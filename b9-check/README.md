# B9 procedure badges: patch and live check

- **Base commit:** `f7856d9fd6c4fb58c8cdade308d71564dfcd2c5b` (origin/main, "B7: What changed before the new exam…", #36)


## Check out the test branch

```bash
git fetch origin
git switch --track origin/vgolden25-b9-badges
node scripts/check.mjs
```

`web/.env.local` must have `LLM_PRICES_USD_PER_MTOK` for your `LLM_MODEL`. Main requires it since A2c.

## Live check with the original B7 pair

These are the same files as B7's live F07 run. Each pair is uploaded as upload 1 and upload 2 of one document. The gold labels (`dev/gold/version_diffs.json`) contain both unchanged and changed clauses:

| UI | Learner | Upload 1 → upload 2 | Unchanged clauses | Changed clauses |
|---|---|---|---|---|
| Arabic | courier, e.g. `HL-103` (nasser@hungerlearn.test) | `courier-pickup-wait-v2-ar.docx` → `courier-pickup-wait-v3-ar.docx` | CW-01, CW-10, CW-11, CW-14–16 | CW-02, 03, 04, 13 |
| English | employee, e.g. `HL-205` (turki@hungerlearn.test) | `employee-delayed-order-v2-en.txt` → `employee-delayed-order-v3-en.txt` | ED-10–12, ED-15, ED-16 | ED-01, 02, 03, 13 |

After upload 2, the document page shows which procedures were **kept** (carried over) and which were **regenerated**. Pick one of each: **U** (unchanged) and **C** (changed).

At every step, capture the badge count in two ways:
- the "الشارات" / "Badges" number on `/learn`, plus a screenshot;
- `psql "$DATABASE_URL" -v learner="'HL-103'" -f b9-check/badge-count.sql`, which mirrors `/learn` exactly and also lists each procedure's state and mastery version.

The number on the page must equal both the number of «حصلت على الشارة» / "Badge earned" markers and the query's `badges`.

| Step | Action | Expected on /learn | Expected badge count |
|---|---|---|---|
| 0 | Admin: upload 1, generate, approve and publish U and C | U and C show no badge | N₀ (the learner's badges before) |
| 1 | Learner: pass U's exam, then C's exam | one marker each on U and C | N₀ + 2 |
| 2 | Admin: upload 2 → U carried over; C regenerated, approved and published | U keeps its marker; C shows «يحتاج إعادة تدريب» / "Needs a refresher" with no marker; the learner has an update notice | N₀ + 1 |
| 3 | Learner: open C; What changed appears first; answer the revised exam **wrong** | C still has no marker | N₀ + 1 |
| 4 | Learner: pass C's revised exam | marker back on C; U unchanged | N₀ + 2 |

In `badge-count.sql`, C's mastery row should show:
- step 2: `needs_refresh` at upload 2's version;
- step 4: `mastered` at upload 2's version.

U stays `mastered` at upload 1's version throughout.

Do steps 0–4 once in the Arabic UI with the Arabic courier document, and once in the English UI with the English employee document.

## Already verified locally (no LLM: stored fixtures instead of docproc and generation)

- `node scripts/check.mjs`: passed (web, docproc, media, scripts).
- `pnpm test:db`: 32/32 passed, including 5 badge tests that use the real `flagAffectedLearners` and `gradeAnswer`.
- `node scripts/verify-app.mjs F05`: 16/16 passed. Screenshots: `../F05-badges-{1-both-passed,2-after-update,3-revised-exam-passed}-{ar,en}.png`
