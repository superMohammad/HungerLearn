# API providers as a switchable second choice

**Risk tier:** High-risk (API keys, `scripts/setup-teammate.mjs`, `AGENTS.md` files; multi-package model change)

<!-- Approval: the approver adds the **Approved:** line here by hand. -->
**Approved:** @superMohammad, 2026-11-28


## Context

Local models stay the default: Gemma 4 on Ollama, EmbeddingGemma, Ovis OCR and human-made clips. Narration has no local model: NAMAA was removed (see the decisions below), so lessons are silent unless a hosted voice is switched on. The goal is that every AI step can also run on a hosted API provider, and switching is a setting only, with no code change. Each new API path is off unless its switch is set. On API providers the pipeline also runs requests in parallel, up to a limit you set, instead of one at a time.

Today:
- **Web LLM** (`web/src/lib/ai.ts`) is already any OpenAI-compatible endpoint. Calls run one at a time: the judge loop in `generation.ts:verifyPackage` and the procedure loop in `pipeline.ts`.
- **docproc LLM** already supports `openai_compat` and `anthropic`.
- **Embeddings** are local only: `embeddings/__init__.py:make_embedder` offers ollama, st_cpu, embeddinggemma and fixture.
- **OCR** is local only: `ocr/__init__.py:make_ocr` offers json_import, ovis and null. Pages are OCR'd one at a time (`graphs/understand.py:105`).
- **TTS** is NAMAA only (`media/src/hlmedia/tts.py`), and it imports torch at module load.
- **Visuals**: nothing is generated. When a catalogued library clip file is missing, the render fails "waiting for clips" (`web/src/lib/media.ts:missingClips`, `hlmedia/cli.py:render`).
- `OLLAMA_URL` is required by `web/src/lib/env.ts` but nothing reads it. It is left over from Wan2.2.

Your decisions (2026-11-28):
- Visuals: image **and** video API, behind an on/off switch.
- TTS: OpenAI-compatible **and** ElevenLabs, behind an on/off switch. Later the same day: remove NAMAA (and CATT tashkeel, torch, CUDA) entirely as too poor; the default is `HLMEDIA_TTS=none`, silent shots whose on-screen text carries the lesson.
- Media keeps rendering only on the GPU PC.
- Web stays OpenAI-compatible only (no `@ai-sdk/anthropic`).

## Tier

**High-risk.** It handles API keys (secrets) and edits `scripts/setup-teammate.mjs` and the `AGENTS.md` files. It is also multi-package and changes models.

Process:
- Save this plan as `docs/plans/2026-11-28-api-provider-switch.md` with an `**Approved:**` line from an approver other than the author.
- Run `/security-review`.
- Measure the eval delta on `dev/` data.
- Ship as stacked PRs, one per step below. Deviation: the steps landed on one branch, opened as one PR; the approver accepts or asks for the split on review.
- Never auto-merge.

## Design: one pattern everywhere

There is one provider switch per AI step:
- Each switch is an explicit enum value, and the local value is the documented default in `.env.example`.
- API settings are read only when the switch selects that API. A missing one fails loudly and names the variable.
- Calls use the existing retry pattern: retry with a structured warning, then raise the last error with the status, the response body (truncated) and the request params.
- A concurrency limit applies per step. Local servers keep `1`. Results are always returned in input order, so outputs stay deterministic.

| Step | Switch | Local (default) | API option(s) | API shape |
|---|---|---|---|---|
| Web LLM | `LLM_BASE_URL` (unchanged) | Ollama | any OpenAI-compatible | `/v1/chat/completions` |
| Web parallelism | `LLM_CONCURRENCY` (new, required) | `1` | e.g. `8` | — |
| docproc LLM | `DOCPROC_LLM` (unchanged) + `DOCPROC_LLM_CONCURRENCY` (new) | openai_compat→Ollama | openai_compat / anthropic | existing |
| Embeddings | `DOCPROC_EMBEDDINGS=openai_compat` (new value) | embeddinggemma | OpenAI, Gemini, Voyage-compatible gateways… | `/v1/embeddings` with `dimensions=DOCPROC_EMBEDDING_DIM` (768 keeps the pgvector schema unchanged) |
| OCR | `DOCPROC_OCR=openai_compat_vision` (new value) + `DOCPROC_OCR_CONCURRENCY` | ovis / json_import | any vision chat model | `/v1/chat/completions` with a base64 PNG and the existing OCR prompt |
| TTS | `HLMEDIA_TTS=none\|openai_compat\|elevenlabs` | none (silent) | OpenAI-compatible, ElevenLabs | `/v1/audio/speech` `response_format=pcm`; ElevenLabs `/v1/text-to-speech/{voice}` `output_format=pcm_24000` (both 24 kHz, the rate NAMAA uses) |
| Visuals | `HLMEDIA_VISUALS=off\|image\|video` | off | image API, video API | `/v1/images/generations` (b64); `/v1/videos` create → poll → `/content` |

## Steps (each is one stacked PR)

### 1. docproc: API embeddings, vision OCR, bounded concurrency

- `config.py`:
  - Add `openai_compat` to `embeddings`, and `openai_compat_vision` to `OcrEngine`.
  - Add `embedding_base_url`, `embedding_api_key`, `ocr_base_url`, `ocr_model`, `ocr_api_key`, `llm_concurrency` and `ocr_concurrency`.
- `embeddings/__init__.py`:
  - New `OpenAICompatEmbedder` (httpx is already a dependency). It batches by `embedding_batch_size`, sends `dimensions`, L2-normalizes, and uses `model_id=f"openai_compat:{model}:{dim}"`.
  - Vectors are stored per `model_id`, so models never mix. Switching costs one re-embed.
  - Wire it into `make_embedder`.
- `ocr/openai_vision.py`:
  - New `OpenAIVisionOCR`, following the `OCRAdapter` contract that `OvisOCR` follows.
  - Move `PLAIN_OCR_PROMPT` from `ovis.py` to `ocr/base.py` so both adapters use it.
  - Wire it into `make_ocr`.
- `graphs/understand.py:ocr_pages`: OCR pages with a bounded `ThreadPoolExecutor(ocr_concurrency)`, keeping page order. Do the same for per-section extraction and change-judge calls with `llm_concurrency`, at the call sites found while implementing.
- `.env.example`, `README.md` and `AGENTS.md` (docproc): document each switch.
- Tests (written first, using `httpx.MockTransport`, no network):
  - the embedder sends `dimensions`, batches and normalizes;
  - 5xx responses are retried, then raised with the status and body;
  - the OCR adapter sends a base64 image and returns the text;
  - a concurrent run equals a sequential run on fixture backends.

### 2. web: parallel LLM calls, drop the dead env var

- `web/src/lib/concurrency.ts`: `createLimiter(limit)` (a FIFO semaphore) and `settleAll(tasks, labels, what)`, which waits for every task and reports every failure by label, so no task keeps writing after the caller failed. `ai.ts` holds one limiter per lane (interactive, background), each `LLM_CONCURRENCY` wide. No new dependency.
- `generation.ts:verifyPackage`: run the lesson judge and question judges at once through `settleAll`; the lane limiter caps the calls.
- `pipeline.ts`: generate the procedures' packages through `settleAll` as well. Check the DB writes for ordering assumptions first.
- `env.ts`:
  - Add `llmConcurrency`, a required positive integer.
  - Remove `ollamaUrl` (unused).
  - Update `.env.example`: show both the local and the API example blocks, and remove the stale Wan2.2 line.
- `scripts/setup-teammate.mjs`: write `LLM_CONCURRENCY`, drop `OLLAMA_URL`.
- Tests:
  - `concurrency.test.ts`: order, max in flight, error propagation;
  - the env test: `LLM_CONCURRENCY` missing or `0` fails.

### 3. media: TTS switch and generated visuals for missing clips

- `hlmedia/settings.py`: a typed frozen dataclass read from `os.environ`, with no new dependency. web passes its env to the `hlmedia` child process, so `web/.env.local` stays the one place to switch.
- `hlmedia/tts/` package:
  - `openai_compat.py` and `elevenlabs.py` convert PCM16 to float32 at 24 kHz.
  - `make_tts(settings)` is the factory.
  - NAMAA and CATT tashkeel are deleted, with torch and the CUDA index; `make_tts` returns None for `none`.
  - API TTS synthesizes shots in parallel (`HLMEDIA_API_CONCURRENCY`).
- `hlmedia/visuals.py`: used only when `HLMEDIA_VISUALS≠off` **and** a shot's catalogued library clip file is missing.
  - The prompt comes from the shot's `visual` and the clip's tags; `must_not_show` is the negative instruction. The orientation sets the size.
  - `image` mode: one still that ffmpeg turns into a clip with a slow zoom (new `compose_still` beside `compose_shot` in `video.py`).
  - `video` mode: a generated clip that goes into the existing `compose_shot`.
  - Results are cached in `MEDIA_OUT_DIR/generated/<sha256(provider, model, prompt, size)>`, so lessons and versions reuse them.
  - A human clip always wins: once the file exists in `media/clips/`, it is used.
  - Shots stay in parallel up to the concurrency limit. The render queue stays serialized (GPU PC only, as you decided).
  - With the switch `off`, behaviour is exactly as today, including the "waiting for clips" failure.
- `spec.py`: `Shot` gains `visual`, `clip_tags` and `must_not_show`. `RenderResult` gains `generated_shots: list[int]`. Mirror this in `web/src/lib/media.ts`:
  - `buildSpec` passes the new fields;
  - `missingClips` only blocks when visuals are off;
  - store `generated_shots` (an existing JSON column if one fits, otherwise a migration, which is the High-risk part of this PR).
- Review UI: lessons with generated shots show a label such as "مشاهد مولّدة بالذكاء الاصطناعي / AI-generated shots" (strings in `src/lib/i18n/`), so the reviewer knows before approving.
- `pyproject.toml`: add `httpx` explicitly. It is already installed transitively, but this is a **new direct dependency that needs your OK**.
- Tests (mocked HTTP):
  - each TTS provider returns 24 kHz float32;
  - a missing key names the variable;
  - `off` plus a missing clip still raises `FileNotFoundError`;
  - `image` and `video` produce a shot and record `generated_shots`;
  - a cache hit makes no second request;
  - retry, then raise with the body.

### 4. Docs and rules

- Root `AGENTS.md`:
  - the table rows for media and web;
  - "Team setup": API options per step;
  - fix "no video generator" to say "optional API visuals for missing clips, off by default".
- `media/AGENTS.md`: the same change.
- `media/clips/CLIP-REQUESTS.md`: note the stand-in behaviour.
- Update the memory entry about "no video generator".

## Verification

- `node scripts/check.mjs`, plus `node scripts/check.mjs media` on the GPU PC, are green for each PR.
- **Default path unchanged:**
  - `docproc eval --real` on `dev/` before and after, with the local config and concurrency 1, then concurrency 4. The scores are identical.
  - `pnpm eval:generation` before and after with the local config. The results are identical apart from timing.
- **API path:** one `dev/` run with an API config for the LLM, embeddings and OCR, reported next to the local numbers (cost from `LLM_PRICES_USD_PER_MTOK`). It is a comparison, not a gate.
- **Media on the GPU PC:** render one lesson with each switch combination:
  - none / openai_compat / elevenlabs × off / image / video;
  - a missing clip produces a generated shot;
  - adding the real clip later replaces it.
- **verify-app:** F03, F04 (review label, video) and F05 (learner lesson video), in Arabic and English.
- `/security-review`: keys are only read server-side, never logged or put in error messages, and never sent to the client.

## Out of scope / follow-ups

- Cost logging for TTS, image and video calls (`ai_calls` is token-based; this needs its own migration and plan).
- English narration (still `null` for English lessons).
- Parallel render queue.
- Rendering on teammate laptops.
- A native Anthropic provider in web.

## Rollback

Every switch's local value restores today's behaviour without a revert. Each stacked PR can also be reverted on its own:
- docproc's new enum values are additive;
- web: `LLM_CONCURRENCY=1` allows one call per lane (two in all when an interactive call meets a background one). Calls of different procedures interleave, but results do not depend on order (temperature 0, one call each);
- media: `HLMEDIA_TTS=none` and `HLMEDIA_VISUALS=off` (NAMAA's removal is reverted with its commit).

## Open questions

1. Is `httpx` OK as a direct `media` dependency?
2. Video API: should OpenAI's `/v1/videos` job shape be the one supported video protocol? Other vendors (Runway, Kling, fal) would each need an adapter later.
