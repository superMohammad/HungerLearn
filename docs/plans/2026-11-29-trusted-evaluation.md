# W6 · More trusted evaluation: hard publication gate, number check, independent judge, judge eval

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
- **Blocking flags:** `canPublishWithFlags(flags)` returns `false` when a flag is in `BLOCKING_FLAGS`: `quote_not_found`, `unknown_clause_ref`, `judge_unsupported`, `number_not_in_source`, `needs_exactly_one_correct_option`, `checklist_needs_required_items`, `order_steps_needs_two_steps`, `timed_decision_needs_time_limit` and `needs_human`. Style flags (`missing_misconception`, `exam_format_repeats_practice`, video flags) stay advisory.
- **Override with a reason:**
  - A reviewer can approve a blocked item only through `approveItemWithOverride(itemId, actor, reason)`. The reason is required, at least 10 characters.
  - It is recorded as the new item-event action `approve_override` with the reason and the flags.
  - "Approve package" skips blocked items and says how many it skipped.
- **Number check:**
  - A pure `numbersNotInSource(itemText, clauseText)` lists every number in the item's text (prompt, options, scene, feedback, key points) that does not occur in its cited clauses, after `foldDigits`.
  - A non-empty result adds the `number_not_in_source` flag.
  - It is applied at generation and on a human edit.
- **Minimum quote length:** a quote must have at least 3 words (`quote_too_short`, blocking), so a one-word quote can no longer "pass" the quote check.
- **Atomic generation:**
  - A package and all its items and events are written in one transaction (`sql().begin`).
  - Videos are queued only after the commit.
- **Review UI:**
  - Blocked items show "This item can't be published until it's fixed, or approve it with a reason".
  - The approve-with-reason form appears.
  - The generation eval's `publishable_with_failed_check` becomes 0, and its unit test changes with the rule.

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

## Rollback

Revert the PRs. No schema change. `approve_override` rows stay in `item_events` as history.
