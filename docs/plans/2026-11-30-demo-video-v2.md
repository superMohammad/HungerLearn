# Demo video v2 and competition deck

**Risk tier:** Enhanced (over 400 changed lines; no app, schema, prompt or pipeline change).
**Author:** Mohammad.
**Approved:** @superMohammad (30 Nov, in session)

## What changes

- `demo-video/`: a new 90 s Remotion composition `HungerLearnDemo90v2` (`src/DemoVideo90v2.tsx`, `src/v2/`),
  registered in `src/Root.tsx`, built from real screenshots of the running app in `public/shots-v2/`.
- `demo-video/scripts/capture-v2.ts`: re-captures those screenshots and the highlight boxes (`boxes.json`).
- `demo-video/presentation/diagrams/`: HTML diagrams used in the deck.
- Root: the competition deck (PDF and PPTX) and the presentation PDF.

## Checks

- `node scripts/check.mjs` passes (the web app, docproc and media are untouched).
- The new composition renders in Remotion Studio; the existing 60 s and 90 s compositions are unchanged.

## Risks and rollback

Nothing users of the app see changes. Rollback: revert the merge commit.
