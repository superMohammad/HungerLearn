# Exam score and pass mark: "You got 2 of 3"

**Risk tier:** Enhanced (it changes the mastery rule behind B5's retry and B9's badges).
**Author:** Yasser (requested after a hands-on test of `main`).
**Approved:** @vGolden25 (owner of B5 and B9; Mohammad owns the mastery rule and is asked to review too)

## Problem

Today a procedure is mastered only when every exam question's latest answer is correct. A single wrong answer
sends the learner back to practice and then re-asks the exam, until every answer is right. In a hands-on test
this felt like an endless loop. The learner never saw a score, and supervisors saw only "mastered" or "in training".

## Decision (agreed with Yasser, 29 Nov)

- **Exam round:** the learner answers every answerable exam question once, and a wrong answer no longer
  interrupts the round. At the end they see a result: "You got 2 of 3".
- **Pass mark:** at least two thirds of the exam questions correct, `correct × 3 ≥ total × 2`. So 1/1, 2/2, 2/3,
  3/4 and 4/5 pass. Passing saves the badge (mastery `mastered`), and the levels (beginner, certified, expert)
  follow as before.
- **Below the pass mark:** the result screen shows the score and a "Practise the missed rules and retake" button.
  - The retake first asks the practice questions of the missed rules (the same clause, or all practice when
    none match).
  - It then re-asks only the exam questions that are still wrong. B5's different-format preference after a
    wrong answer is kept.
  - The score is recomputed from each question's latest answer.
- **Where it shows:**
  - the learner's procedure screen (the result);
  - «تدريبي» / "My training" (the score and passed or not, per procedure, next to the badges and level);
  - the admin readiness page (a new "Exam results" table of every learner × procedure with a finished round).

## Design

- No new table, no migration. Rounds are derived from the existing `attempts` timeline by one pure function,
  `examRounds` in `compose.ts`:
  - Round 1 needs every exam item.
  - Each later round needs the items whose latest answer was wrong when the previous round ended.
  - A round ends when all of its items have an answer.
  - A passing round is final: the procedure stays passed.
- `nextStep` uses it:
  - practice first;
  - then the round's due exam items;
  - then `{ kind: "result", correct, total, passed }`.
  - After a failed round it waits on the result screen until the learner chooses to retake (`?retake=1`), or
    has already answered something after the round ended.
- `masteryState` uses the same function, so the stored state, the badge and the screen always agree.
- Not touched: `readiness.ts`, the text-to-SQL view and its read-only role, and migrations. The readiness page reads scores
  through a new `exam-results.ts`.

## Verification

- Unit tests in `logic.test.ts` (written first): rounds, the pass mark at 1, 2, 3, 4 and 5 questions, the result
  screen, retake practice and exam order, B5's format switch in a retake, the sticky pass, and same-timestamp
  ordering.
- `pnpm test:db` and `node scripts/check.mjs web`.
- verify-app F05 in AR and EN, plus a manual run: 3 exam questions, one wrong → "2 of 3", passed and badge;
  two wrong → "1 of 3", then retake → passed.

## Risks and rollback

- Some learners already have answers that pass a round under the new rule (for example 2 of 3) while their row
  still says in training. There are two catch-ups:
  - The procedure screen saves the badge when it shows a passed result.
  - `pnpm mastery:recompute` (`reconcilePassedMastery`) does it once for everyone, so My training, readiness and
    the badges agree before anyone opens the screen.
  - Both go through the same `storeMastery`, which keeps a later `needs_refresh` as it is. Re-running changes
    nothing.
- Revert the PR to restore the all-correct rule. No data migration either way.
