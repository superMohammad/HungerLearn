"""Optional hosted visuals for shots whose library clip has not been filmed yet (HLMEDIA_VISUALS).

Human-made clips in media/clips always win: a shot is generated only while its catalogued clip
file is missing, and the moment the real file lands the next render uses it. `image` asks an
OpenAI-compatible /images/generations for one still (the render adds a slow zoom); `video` runs an
OpenAI-style /videos job (create, poll, download). Results are cached by provider, model, prompt
and size, so the same shot across lessons, re-renders and v2 carry-overs is paid for once.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import time
from pathlib import Path
from typing import Literal, Protocol

import httpx

from hlmedia.http import BODY_CHARS, ApiCallError, create, json_of, request
from hlmedia.settings import MediaSettings
from hlmedia.video import probe_seconds

Orientation = Literal["portrait", "landscape"]

# Sizes the OpenAI image and video APIs accept that match the render's 9:16 / 16:9 frames.
IMAGE_SIZES: dict[str, str] = {"portrait": "1024x1536", "landscape": "1536x1024"}
VIDEO_SIZES: dict[str, str] = {"portrait": "720x1280", "landscape": "1280x720"}
VIDEO_SECONDS = (4, 8, 12)  # clip lengths a /videos job accepts; the render trims or stretches to the shot
VIDEO_POLL_S = 5.0
VIDEO_MAX_POLLS = 120  # 10 minutes at VIDEO_POLL_S
API_BACKOFF_S = 2.0


class Visuals(Protocol):
    kind: Literal["image", "video"]

    def generate(self, prompt: str, orientation: Orientation, seconds: float) -> Path: ...


def shot_prompt(visual: str, tags: list[str], must_not_show: list[str]) -> str:
    """The shot's planned visual, the catalogued clip's tags, and what must not appear."""
    parts = [visual.strip().rstrip(".") + "."]
    if tags:
        parts.append(f"Scene: {', '.join(tags)}.")
    parts.append("Realistic training footage, natural light, Saudi setting; no text, captions, logos or watermarks.")
    if must_not_show:
        parts.append(f"Do not show: {'; '.join(must_not_show)}.")
    return " ".join(parts)


def _cache_path(cache_dir: Path, parts: list[str], suffix: str) -> Path:
    key = hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode("utf-8")).hexdigest()
    return cache_dir / f"{key}{suffix}"


IMAGE_MAGIC = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")


def _is_image(data: bytes) -> bool:
    return data.startswith(IMAGE_MAGIC) or (data[:4] == b"RIFF" and data[8:12] == b"WEBP")


def _cache_image(path: Path, data: bytes, what: str) -> Path:
    """Only a real PNG/JPEG/WebP enters the cache: an error page served with 200 would be reused forever."""
    if not _is_image(data):
        raise ApiCallError(f"{what}: the response is not an image ({len(data)} bytes, starts {data[:16]!r}); not cached")
    return _write_atomic(path, data)


def _cache_video(path: Path, data: bytes, what: str) -> Path:
    """Only a clip ffprobe can read enters the cache (two renders asking for the same shot never see half a file)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.stem}.{os.getpid()}.tmp{path.suffix}")
    tmp.write_bytes(data)
    try:
        seconds = probe_seconds(tmp)
    except RuntimeError as e:
        tmp.unlink()
        raise ApiCallError(f"{what}: the downloaded clip is not a readable video ({len(data)} bytes); not cached: {e}") from e
    if seconds <= 0:
        tmp.unlink()
        raise ApiCallError(f"{what}: the downloaded clip has no duration; not cached")
    os.replace(tmp, path)
    return path


def _write_atomic(path: Path, data: bytes) -> Path:
    """Two renders asking for the same shot never see a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)
    return path


class ImageVisuals:
    kind: Literal["image", "video"] = "image"

    def __init__(self, client: httpx.Client, base_url: str, api_key: str, model: str, max_retries: int, backoff_s: float,
                 cache_dir: Path) -> None:
        self.client, self.base = client, base_url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.model, self.max_retries, self.backoff_s, self.cache_dir = model, max_retries, backoff_s, cache_dir

    def generate(self, prompt: str, orientation: Orientation, seconds: float) -> Path:
        size = IMAGE_SIZES[orientation]
        path = _cache_path(self.cache_dir, ["image", self.base, self.model, prompt, size], ".png")
        if path.is_file():
            return path
        what = f"image model={self.model} size={size}"
        body = {"model": self.model, "prompt": prompt, "size": size, "n": 1}
        data = json_of(create(self.client, f"{self.base}/images/generations", self.headers, body,
                              self.max_retries, self.backoff_s, what), what)
        try:
            item = data["data"][0]
        except (KeyError, IndexError, TypeError) as e:
            raise RuntimeError(f"{what}: no image in the response ({e!r}): {str(data)[:BODY_CHARS]}") from e
        if item.get("b64_json"):
            return _cache_image(path, base64.b64decode(item["b64_json"]), what)
        if item.get("url"):  # a signed download link: no API key on it
            r = request(self.client, "GET", item["url"], {}, None, None, self.max_retries, self.backoff_s, f"{what} download")
            return _cache_image(path, r.content, what)
        raise RuntimeError(f"{what}: the response has neither b64_json nor url: {str(data)[:BODY_CHARS]}")


class VideoVisuals:
    kind: Literal["image", "video"] = "video"

    def __init__(self, client: httpx.Client, base_url: str, api_key: str, model: str, max_retries: int, backoff_s: float,
                 cache_dir: Path, poll_s: float, max_polls: int) -> None:
        self.client, self.base = client, base_url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.model, self.max_retries, self.backoff_s, self.cache_dir = model, max_retries, backoff_s, cache_dir
        self.poll_s, self.max_polls = poll_s, max_polls

    def generate(self, prompt: str, orientation: Orientation, seconds: float) -> Path:
        size = VIDEO_SIZES[orientation]
        length = next((s for s in VIDEO_SECONDS if s >= seconds), VIDEO_SECONDS[-1])
        path = _cache_path(self.cache_dir, ["video", self.base, self.model, prompt, size, str(length)], ".mp4")
        if path.is_file():
            return path
        what = f"video model={self.model} size={size} seconds={length}"
        body = {"model": self.model, "prompt": prompt, "size": size, "seconds": str(length)}
        job = json_of(create(self.client, f"{self.base}/videos", self.headers, body,
                             self.max_retries, self.backoff_s, what), what)
        job_id = str(job.get("id", ""))
        if job_id == "":
            raise RuntimeError(f"{what}: the create response has no job id: {str(job)[:BODY_CHARS]}")
        for _ in range(self.max_polls):
            if job.get("status") in ("completed", "succeeded"):
                r = request(self.client, "GET", f"{self.base}/videos/{job_id}/content", self.headers, None, None,
                            self.max_retries, self.backoff_s, f"{what} job={job_id} download")
                return _cache_video(path, r.content, what)
            if job.get("status") in ("failed", "cancelled", "expired"):
                error = job.get("error")
                detail = error.get("message", error) if isinstance(error, dict) else error
                raise RuntimeError(f"{what} job={job_id} {job.get('status')}: {detail}")
            time.sleep(self.poll_s)
            job = json_of(request(self.client, "GET", f"{self.base}/videos/{job_id}", self.headers, None, None,
                                  self.max_retries, self.backoff_s, f"{what} job={job_id} status"), what)
        raise TimeoutError(f"{what} job={job_id} still {job.get('status')!r} after {self.max_polls} polls "
                           f"of {self.poll_s:.0f} s")


def make_visuals(settings: MediaSettings, cache_dir: Path) -> Visuals | None:
    """None when HLMEDIA_VISUALS=off: a missing library clip then fails the render, as before."""
    if settings.visuals.mode == "off":
        return None
    endpoint, api = settings.visuals.endpoint, settings.api
    if endpoint is None or api is None:
        raise ValueError(f"HLMEDIA_VISUALS={settings.visuals.mode} has no endpoint settings")
    client = httpx.Client(timeout=api.timeout_s)
    if settings.visuals.mode == "image":
        return ImageVisuals(client, endpoint.base_url, endpoint.api_key, endpoint.model, api.max_retries, API_BACKOFF_S,
                            cache_dir)
    return VideoVisuals(client, endpoint.base_url, endpoint.api_key, endpoint.model, api.max_retries, API_BACKOFF_S,
                        cache_dir, VIDEO_POLL_S, VIDEO_MAX_POLLS)
