# W6 · More trusted evaluation: hard publication gate, number check, independent judge, judge eval

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** Enhanced. Generation and verification pipeline change in `web/`, two stacked PRs. No schema or migration change, no prompt text change for the generator.

## Problem

Post-demo feedback (2026-11-28): "evaluation more trusted". What the v3 run (65 packages, gemma4) showed:

- **Flagged items can still be published.** `canPublishWithFlags` returns `true`, so "approve package" publishes items whose quote was not found or which the judge rejected. The generation eval's `publishable_with_failed_check` is above 0 by design (plan `2026-11-27-generation-eval.md`, which left the gates to teammate C's lane. This plan takes them on at Mohammad's request; C is told in the PR).
- **The generator also judges itself:**
  - The same model generated and judged every item.
  - The judge flagged 94 of 293 items, and nobody knows how often it is right.
- **Numbers are not checked deterministically:**
  - The quote check proves the quote is in the clause, but not that the item's own text keeps the clause's numbers (minutes, amounts).
  - A changed "10 minutes" passes when the judge misses it.
- **Generation is not atomic:** a DB error halfway through left 10 partial packages in the v3 run.

## Scope

### PR 1 · `feat/trusted-eval`: deterministic gates
- **Blocking flags:** `canPublishWithFlags(flags)` returns `false` when a flag is in `BLOCKING_FLAGS`:
  - quote and source checks: `quote_not_found`, `quote_too_short`, `unknown_clause_ref`, `judge_unsupported`;
  - question shape: `needs_exactly_one_correct_option`, `checklist_needs_required_items`, `order_steps_needs_two_steps`, `timed_decision_needs_time_limit`;
  - `needs_human`.

  Style, video and number flags stay advisory.
- **Override with a reason:**
  - A reviewer can approve a **blocked, not-yet-approved** item only through `approveItemWithOverride` (reason ≥ 10 characters). It is recorded as `approve_override`, with the note `flags: … | reason: …`.
  - "Approve package" approves only publishable items and says how many it skipped.
  - Publishing also holds back approved items that fail the gate and have no override event, which covers approvals made before this change and carried-over items.
- **Number check (advisory, decided after measuring):**
  - `number_not_in_source` lists numbers in the item's **rule text** that its cited source doesn't print. For questions, that is the correct options, `correct_order` and feedback; for lessons, the title, key points, on-screen text and narration.
  - It does not check the scene, the prompt or wrong options, because distractors carry wrong numbers on purpose and scenarios carry made-up ones.
  - It is advisory, not blocking, because a source may write a number in words ("two years" vs "2 years").
  - On the 293 v3 items, checking all text flagged 44 items (mostly false alarms) and rule text only flagged 16.
- **Minimum quote length:** a quote needs at least 3 words (`quote_too_short`, blocking). It flags 8 of the 293 v3 items.
- **Edits keep what they cannot recompute:** an edited question keeps `needs_human` and `unknown_clause_ref`.
- **Atomic writes:**
  - A package, its items and its events are written in one transaction, and videos are queued after the commit.
  - Each review status change is a transaction with an optimistic status check.
- **Review UI:** blocked items show one plain line ("This item failed a check…") and the approve-with-reason form.
- **Eval:**
  - `publishable_with_failed_check` counts items with a blocking or eval-only failure that the rule would still publish. It is 0 by construction once the gate is in.
  - Advisory-only items are reported separately as `publishable_with_advisory_flag`.

### PR 2 · `feat/judge-eval`: independent judge and its own score (stacked on PR 1)
- **Separate judge model:**
  - `LLM_JUDGE_MODEL` (and optional `LLM_JUDGE_BASE_URL` / `LLM_JUDGE_API_KEY`) selects the judge. Unset means the generator's endpoint and model, which is today's behaviour.
  - The model used is recorded in `ai_calls` and in the eval JSON (`judge_model`, `judge_independent`).
- **Judge eval:**
  - Labelled cases come from the dev gold clauses. Each gold quote is "supported", and three pure mutations make it "unsupported": a number swap, a negation and an actor swap.
  - `pnpm eval:generation --judge` reports the judge's precision, recall and accuracy per mutation type and language.
- **Repeated runs:** `--runs N` repeats the generation eval and reports mean ± 95 % CI (t-distribution) for each headline metric.

## Verification

- Unit tests written first:
  - `canPublishWithFlags` per flag;
  - `numbersNotInSource` (Arabic-Indic digits, decimals, times like 10:30, no false hit on clause IDs);
  - the quote minimum;
  - the mutations;
  - the CI maths.
- A transaction test in `test:db`: a failing item insert leaves no package.
- `node scripts/check.mjs web` passes. `verify-app F04` is checked by hand on the dev database (blocked item: the reason form; approve package: the skipped count), in AR and EN with screenshots.
- **Eval delta on `dev/`:** `pnpm eval:generation` before and after PR 1 on one dev original, run locally with gemma4. `publishable_with_failed_check` should be 0 after. The judge eval reports its first numbers in PR 2.
- Fresh-context `reviewer` pass with all must-fix findings resolved.

## Judge eval: first numbers (PR 2)

`pnpm eval:generation --judge` on six dev v1 originals (3 AR, 3 EN), run 2026-11-29 with local `gemma4:latest`. The judge is the generator's model (`judge_independent: false`), because no second model was configured. "Positive" means unsupported.

| Cases | Total | Caught (TP) | Missed (FN) | False alarm (FP) | Precision | Recall | Accuracy |
|---|---|---|---|---|---|---|---|
| All | 109 | 45 | 2 | 0 | 100 % | 95.7 % | 98.2 % |
| Gold quotes (supported) | 62 | – | – | 0 | – | – | 100 % |
| Number swap | 7 | 6 | 1 | 0 | 100 % | 85.7 % | 85.7 % |
| Negation | 13 | 12 | 1 | 0 | 100 % | 92.3 % | 92.3 % |
| Actor swap | 27 | 27 | 0 | 0 | 100 % | 100 % | 100 % |
| Arabic | 52 | 20 | 1 | 0 | 100 % | 95.2 % | 98.1 % |
| English | 57 | 25 | 1 | 0 | 100 % | 96.2 % | 98.2 % |

- **Reading:** the judge rarely flags a true quote, and misses about 1 in 20 planted errors. The misses are on numbers and negations, which is where the deterministic gates of PR 1 help: `number_not_in_source` and the quote check.
- **Caveat:** the sample is small (7 number cases), so these are a baseline, not a guarantee.
### Second model: Qwen judges (2026-11-29)

The same command and the same six originals, with `LLM_JUDGE_MODEL=qwen4-max` (Alibaba Model Studio, OpenAI-compatible endpoint). The generator is gemma4, so `judge_independent: true`.

| Cases | Total | Caught (TP) | Missed (FN) | False alarm (FP) | Precision | Recall | Accuracy |
|---|---|---|---|---|---|---|---|
| All | 109 | 46 | 1 | 0 | 100 % | 97.9 % | 99.1 % |
| Gold quotes (supported) | 62 | – | – | 0 | – | – | 100 % |
| Number swap | 7 | 6 | 1 | 0 | 100 % | 85.7 % | 85.7 % |
| Negation | 13 | 13 | 0 | 0 | 100 % | 100 % | 100 % |
| Actor swap | 27 | 27 | 0 | 0 | 100 % | 100 % | 100 % |
| Arabic | 52 | 20 | 1 | 0 | 100 % | 95.2 % | 98.1 % |
| English | 57 | 26 | 0 | 0 | 100 % | 100 % | 100 % |

- **Reading:** the independent judge catches the negation gemma4 missed, and still never flags a true quote. Both judges miss one Arabic number swap, which is what the deterministic `number_not_in_source` check is for.
- **Used:** the v3 training was re-generated with this split (gemma4 writes, Qwen judges): 289 judge calls on 65 packages.

## Rollback

Revert the PRs. No schema change. `approve_override` rows stay in `item_events` as history.
