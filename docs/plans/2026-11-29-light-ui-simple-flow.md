# W5 · Light UI in the HungerStation colours, and a simpler admin workflow

**Approved:** @superMohammad, 2026-11-29 (given by Mohammad in the Claude Code session: "if something need approve you do it … finish everything so nothing left to do"; the agent wrote this line on his instruction)

**Risk tier:** Enhanced. Two stacked PRs in `web/` (and `docs/design-identity.md`); the second is over 400 changed lines. No High-risk paths, no schema, prompt or pipeline change.

## Problem

Post-demo feedback (2026-11-28): "better UI with a light background instead of brown, and an easier workflow that hides complexity". Screenshots of the current app (AR and EN) show why:

- **Brown:** on any device set to dark mode, `globals.css` switches the whole app to a deep-brown theme. Even in light mode, the landing "journey" band, the footer, the sign-in side panel and the phone mock-up are deep brown (`--night`).
- **Complexity:**
  - The upload form asks for a technical ID (slug) and a partner type for every role.
  - The document page lists every pipeline job, clause hashes and raw step names, and has no way to generate all procedures at once.
  - The review queue renders every pending item in one list (about 34,000 px tall with the v3 content).
  - The review panel shows judge notes, video shot specs and the audit log at the same weight as the item itself.

## Scope

### PR 1 · `feat/light-ui`: light only, same identity colours
- **Remove the dark theme:** delete the `prefers-color-scheme: dark` block and the dark logo swap in `ui.tsx`.
- **Light surfaces:** keep HungerStation yellow `#FFD700` as the accent and brown `#471C09`/`#5E2D20` as ink and brand. The page background becomes near-white warm (`#FFFCF3`), cards white, secondary surfaces pale yellow.
- **Replace the deep-brown blocks:**
  - Landing journey band and footer: light bands with a yellow rule.
  - Sign-in side panel: photo with a light scrim and brown text.
  - Phone mock-up and level card: white with a light border (`border-ink/10`, `border-line`).
  - Readiness page: the overall-readiness block becomes a white card with a yellow top rule.
- **Header:** the name comes first, then the language switch and sign out side by side, with sign out at the outer edge in both languages. The language switch also renders while the account menu is still loading.
- **Learner "What changed?" notice:** built at render time from the learner's procedures that need a refresher, in the UI language, with a link to the What-changed lesson (`?changes=1`). Before, it showed a message stored at upload time in the document's language, so it stayed Arabic in the English UI. The stored notification rows are still written as the record of the change.
  - The `--night*` tokens are removed, so nothing can bring brown blocks back.
- **Rewrite `docs/design-identity.md`** to describe the identity the app actually uses: light, HungerStation colours, Arabic-first, IBM Plex Sans Arabic, mono numbers, Naskh for source quotes, slide-in panels, no traffic-light colours.
  - The `AGENTS.md` "Frontend design rules" line still says "Obsidian, dark-first, cyan". It is a High-risk path, so it changes in a separate one-line PR for Mohammad.

### PR 2 · `feat/simple-flow`: hide complexity (stacked on PR 1)
- **Upload:**
  - The document ID is derived from the file name by a pure, unit-tested `documentIdFromFileName`, which makes it unique against existing IDs. When the name has no Latin letters, the ID is `manual-<yyyymmdd-hhmm>`.
  - The ID field moves into a collapsed "Advanced" section, where an admin can still type one.
  - Partner type is shown only when the role is "partner".
- **Document page:**
  - A 4-step progress stepper (Read → Procedures → Training → Review) computed by a pure `pipelineStage(jobs, procedures, packages)`.
  - A "Generate all" button that queues every procedure without a package, through the same queue as the per-procedure button.
  - The raw job log moves behind "Details".
  - Clause quotes collapse per procedure ("Source clauses (n)"), and clause hashes are hidden.
- **Review queue:**
  - Filter tabs: "Needs attention", "Ready to approve", "All".
  - A document filter.
  - At most 30 items per page, with a count and "Show more".
- **Review panel:** judge note, video shot specs and the audit log go behind "Details". The item, its source clause and the decision buttons stay on top.
- **Feedback:** every action button shows a pending state. Publish, generate and reject show a one-line confirmation after success.

## Verification

- Unit tests written first: `documentIdFromFileName` and `pipelineStage`.
- `node scripts/check.mjs web` passes.
- `node scripts/verify-app.mjs F01 F02 F03 F06 F08` in AR and EN. F05 (learner refresh notice) runs in CI, because it needs a disposable database. F04 and F07 need a live LLM and are checked by hand on the dev database.
- Before and after full-page screenshots of the landing, sign-in, admin, document, review and learner pages in AR and EN, plus learner mobile, and the sign-in page with the OS in dark mode.
- Fresh-context `reviewer` pass with all must-fix findings resolved.
- Eval delta: n/a. No prompt, model, pipeline or docproc change.

## Rollback

Revert the PRs. No schema or data change.
