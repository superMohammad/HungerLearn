"""`hlmedia render --spec spec.json --out-dir DIR --cache-dir DIR --result result.json`

Per lesson: (1) narration for every narrated shot when HLMEDIA_TTS names a hosted voice (default
none: silent shots, the on-screen text carries the lesson); (2) a shot whose library clip is not filmed
yet gets a hosted visual when HLMEDIA_VISUALS is on, fetched while the narration is made, and
otherwise fails the render with the missing file names; (3) per shot, the clip or still is fitted
to the shot length, the HungerLearn logo (top-right) and the on-screen text are overlaid, and the
narration is laid over it; (4) shots are concatenated into one MP4.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import time
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

from hlmedia.overlay import render_overlay
from hlmedia.settings import load_settings
from hlmedia.spec import RenderResult, RenderSpec, Shot
from hlmedia.timing import SIZES, shot_duration, slowdown
from hlmedia.tts import SAMPLE_RATE, Tts, make_tts
from hlmedia.video import compose_shot, compose_slide, compose_still, concat, probe_seconds
from hlmedia.visuals import Visuals, make_visuals, shot_prompt

log = logging.getLogger("hlmedia")


def _needs_visual(shot: Shot) -> bool:
    return shot.clip_file is not None and not Path(shot.clip_file).is_file()


def render(spec: RenderSpec, out_dir: Path, tts: Tts | None, visuals: Visuals | None, visuals_concurrency: int) -> RenderResult:
    """`visuals_concurrency`: generated shots requested at once (HLMEDIA_API_CONCURRENCY)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    started = time.time()
    missing = [i for i, s in enumerate(spec.shots) if _needs_visual(s)]
    if missing and visuals is None:
        files = [spec.shots[i].clip_file for i in missing]
        raise FileNotFoundError(f"library clips not found: {files} (see media/clips/CLIP-REQUESTS.md, "
                                "or set HLMEDIA_VISUALS to fill them with generated shots)")
    narrated = [s.narration for s in spec.shots if s.narration] if tts is not None else []
    if narrated and spec.language != "ar":
        raise ValueError("Lesson narration is Arabic only; English shots must have narration=null")

    with ThreadPoolExecutor(max_workers=max(1, min(visuals_concurrency, len(missing)))) as pool:
        # Hosted visuals download while the narration is made; each is cached, so a re-render is free.
        pending: dict[int, Future[Path]] = {
            i: pool.submit(visuals.generate, shot_prompt(spec.shots[i].visual, spec.shots[i].clip_tags,
                                                         spec.shots[i].must_not_show),
                           spec.orientation, spec.shots[i].seconds)
            for i in missing
        } if visuals is not None else {}
        voices = iter(tts.synthesize(narrated)) if tts is not None and narrated else iter(())
        audio = [next(voices) if narrated and s.narration else None for s in spec.shots]
        if narrated:
            log.info("narration ready", extra={"seconds": round(time.time() - started, 1)})
        generated = {i: f.result() for i, f in pending.items()}
    if generated:
        log.info("generated visuals ready", extra={"shots": sorted(generated), "seconds": round(time.time() - started, 1)})

    size = SIZES[spec.orientation]
    shot_files: list[Path] = []
    total = 0.0
    for i, (shot, voice) in enumerate(zip(spec.shots, audio)):
        duration = shot_duration(shot.seconds, None if voice is None else len(voice) / SAMPLE_RATE)
        overlay = render_overlay(size, Path(spec.brand_logo), shot.on_screen_text, spec.language, out_dir / f"overlay_{i}.png")
        shot_file = out_dir / f"shot_{i}.mp4"
        if i in generated and visuals is not None and visuals.kind == "image":
            compose_still(generated[i], size, overlay, voice, duration, shot_file)
        elif shot.clip_file is None:
            compose_slide(size, overlay, voice, duration, shot_file)
        else:
            clip = generated.get(i, Path(shot.clip_file))
            compose_shot(clip, size, overlay, voice, slowdown(probe_seconds(clip), duration), duration, shot_file)
        shot_files.append(shot_file)
        total += duration
    video = out_dir / "lesson.mp4"
    concat(shot_files, video)
    log.info("lesson rendered", extra={"seconds": round(time.time() - started, 1), "duration_s": round(total, 2)})
    return RenderResult(video=str(video.resolve()), duration_s=round(total, 2), generated_shots=sorted(generated))


class ExtrasFormatter(logging.Formatter):
    """Appends a record's structured `extra=` fields as JSON, so retry warnings carry call, url, attempt, error."""

    _STANDARD = frozenset(logging.LogRecord("", 0, "", 0, "", None, None).__dict__) | {"message", "asctime"}

    def format(self, record: logging.LogRecord) -> str:
        extras = {k: v for k, v in record.__dict__.items() if k not in self._STANDARD}
        line = super().format(record)
        return f"{line} {json.dumps(extras, ensure_ascii=False, default=str)}" if extras else line


def configure_logging() -> None:
    """INFO for hlmedia; httpx stays at WARNING, since its INFO lines print full URLs, signed-link tokens included."""
    handler = logging.StreamHandler()
    handler.setFormatter(ExtrasFormatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def main() -> None:
    configure_logging()
    parser = argparse.ArgumentParser(prog="hlmedia")
    sub = parser.add_subparsers(dest="command", required=True)
    r = sub.add_parser("render", help="render a lesson video from library clips (or generated shots for missing ones)")
    r.add_argument("--spec", type=Path, required=True)
    r.add_argument("--out-dir", type=Path, required=True)
    r.add_argument("--cache-dir", type=Path, required=True, help="where generated visuals are kept and reused")
    r.add_argument("--result", type=Path, required=True)
    args = parser.parse_args()
    settings = load_settings(os.environ)
    spec = RenderSpec.model_validate(json.loads(args.spec.read_text(encoding="utf-8")))
    concurrency = settings.api.concurrency if settings.api is not None else 1
    result = render(spec, args.out_dir, make_tts(settings), make_visuals(settings, args.cache_dir), concurrency)
    args.result.write_text(result.model_dump_json(indent=2), encoding="utf-8")
    print(result.model_dump_json())


if __name__ == "__main__":
    main()
