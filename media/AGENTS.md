# AGENTS.md — media

Package rules for `media/` (`hlmedia`, lesson videos). The root `AGENTS.md` (workflow, risk tiers, `node scripts/check.mjs`) applies too.

- Runs only on the project owner's private GPU machine: never install CUDA torch or run `hlmedia` on a teammate laptop. `node scripts/check.mjs` checks media only where `media/.venv` exists, and CI does not check it, so the GPU machine's owner runs `node scripts/check.mjs media` before a media PR merges.
- Setup: `uv venv .venv && VIRTUAL_ENV=.venv uv pip install --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match -e ".[dev]"`; tests: `.venv/bin/pytest -q`; lint: `.venv/bin/ruff check src tests`.
- `media` pins torch 2.8 / CUDA 12.8 because `habibi-tts` (NAMAA inference) requires torch<2.9. NAMAA and its Habibi Najdi reference clip are CC BY-NC-SA (non-commercial).
- Clips are human-made and live in `clips/` (requested in `CLIP-REQUESTS.md`, catalogued in `library.json`). CATT tashkeel is applied inside NAMAA's TTS step only and never shown. Courier videos are vertical, partner videos horizontal. Renders are serialized on one GPU queue.
- Providers are switched by `HLMEDIA_*` variables (`src/hlmedia/settings.py`), which web passes through from `web/.env.local`:
  - `HLMEDIA_TTS=namaa` (default) | `openai_compat` (`/audio/speech`, `pcm`) | `elevenlabs` (`pcm_24000`). Every provider returns 24 kHz float32 per narration in input order (`src/hlmedia/tts/`); hosted ones speak shots in parallel (`HLMEDIA_API_CONCURRENCY`) and get plain text, no tashkeel.
  - `HLMEDIA_VISUALS=off` (default) | `image` | `video`: only a shot whose catalogued clip file is missing is generated (`src/hlmedia/visuals.py`), from its `visual`, the clip's tags and `must_not_show`. A filmed clip always wins. Results are cached under `--cache-dir` by provider, model, prompt and size. `RenderResult.generated_shots` lists them; web stores it and the review page marks those shots.
  - Hosted calls go through `src/hlmedia/http.py` (retry with a structured warning and backoff, then raise with status and body; never the narration, prompt or key). Tests mock HTTP and never touch the network or the GPU.
