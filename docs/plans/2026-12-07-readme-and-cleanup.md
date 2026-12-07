# Project README and repository cleanup

**Risk tier:** Enhanced (over 400 changed lines from deleted files; no app, schema, prompt or pipeline change).
**Author:** Mohammad.
**Approved:** @superMohammad (7 Dec, in session: asked for a README with video, images and diagrams, and for
files the project does not need to run to be removed)

## What changes

- `README.md` (new): what Hunger Learn does, the measured numbers from `eval_dev_real.json`, the six stages,
  screenshots, the three diagrams, the stack, how to run it and the repository map.
- `docs/media/`: the 90 s walkthrough (`HungerLearnDemo90v2`, rendered once from `demo-video/`) as MP4 and a
  GIF preview.
- `docs/images/`: compressed screenshots of the running app (from `demo-video/public/shots-v2/`).
- `docs/diagrams/`: PNG/JPG renders of the HTML diagrams in `demo-video/presentation/`.
- Removed, because nothing in the app, its checks or its docs uses them:
  - the competition deck (`Hunger Learn — Competition Deck.pdf/.pptx`) and `HungerLearn_Presentation.pdf`;
  - `hungerlearn-pages-guide.html/.pdf` and `mvp-roadmap.html` (one-off presentation pages);
  - `assets/photo_2026-11-21_14-38-17.jpg` (an unreferenced copy of the logo in `web/public/brand/`);
  - `demo-video/` (the Remotion project behind the video; its output now lives in `docs/media/`).
- Kept, because the code, checks or agent rules reference them: `docs/plans/`, `data/synthetic_sops/qa/results/`,
  `engineering-best-practices.md`, `universal-ai-engineering-workflow.html`, `hunger-learn-mvp-architecture.md`.

## Checks

- `rg` finds no reference to any removed path outside the removed files themselves.
- `node scripts/check.mjs` passes (web, docproc, media and scripts are untouched).
- Every image and video linked from `README.md` exists in the branch.

## Risks and rollback

Nothing users of the app see changes. The removed files stay in git history. Rollback: revert the merge commit.
