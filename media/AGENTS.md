# AGENTS.md — media

Package rules for `media/` (`hlmedia`, lesson videos). The root `AGENTS.md` (workflow, risk tiers, `node scripts/check.mjs`) applies too.

- Renders run on the project owner's machine only (team decision); there is no local model any more, so no GPU or torch is needed. `node scripts/check.mjs` checks media only where `media/.venv` exists, and CI does not check it, so the owner runs `node scripts/check.mjs media` before a media PR merges.
- Setup: `uv venv .venv && VIRTUAL_ENV=.venv uv pip install -e ".[dev]"`; tests: `.venv/bin/pytest -q`; lint: `.venv/bin/ruff check src tests`. Needs `ffmpeg`/`ffprobe` on PATH.
- Clips are human-made and live in `clips/` (requested in `CLIP-REQUESTS.md`, catalogued in `library.json`). Courier videos are vertical, partner videos horizontal. Renders are serialized on one queue.
- Providers are switched by `HLMEDIA_*` variables (`src/hlmedia/settings.py`), which web passes through from `web/.env.local`:
  - `HLMEDIA_TTS=none` (default: silent shots, the on-screen text carries the lesson) | `openai_compat` (`/audio/speech`, `pcm`) | `elevenlabs` (`pcm_24000`). Each voice returns 24 kHz float32 per narration in input order (`src/hlmedia/tts/`) and speaks shots in parallel (`HLMEDIA_API_CONCURRENCY`). NAMAA (local Najdi TTS) was removed on 2026-11-28 as too poor; do not bring a local TTS back unless asked.
  - `HLMEDIA_VISUALS=off` (default) | `image` | `video`: only a shot whose catalogued clip file is missing is generated (`src/hlmedia/visuals.py`), from its `visual`, the clip's tags and `must_not_show`. A filmed clip always wins. Results are cached under `--cache-dir` by provider, model, prompt and size. `RenderResult.generated_shots` lists them; web stores it and the review page marks those shots.
  - Hosted calls go through `src/hlmedia/http.py` (retry with a structured warning and backoff, then raise with status and body; never the narration, prompt or key). Tests mock HTTP and never touch the network.
