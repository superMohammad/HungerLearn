"""Switchable TTS and visuals providers (hosted APIs), with mocked HTTP only. No GPU, no network."""
from __future__ import annotations

import base64
import io
import json
from pathlib import Path

import httpx
import numpy as np
import pytest
from PIL import Image

import subprocess

from hlmedia.cli import render
from hlmedia.http import ApiCallError
from hlmedia.settings import load_settings
from hlmedia.spec import RenderSpec
from hlmedia.tts import SAMPLE_RATE
from hlmedia.tts.elevenlabs import ElevenLabsTts
from hlmedia.tts.openai_compat import OpenAICompatTts
from hlmedia.visuals import ImageVisuals, VideoVisuals, shot_prompt

ASSETS = Path(__file__).resolve().parents[1] / "assets"
LOGO = ASSETS / "hungerlearn-logo.png"


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def _pcm(samples: list[int]) -> bytes:
    return np.asarray(samples, dtype="<i2").tobytes()


def _mp4_bytes(tmp_path: Path) -> bytes:
    clip = tmp_path / "tiny.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x334455:s=64x64:r=24:d=1",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)], check=True)
    return clip.read_bytes()


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 96), (200, 120, 40)).save(buf, format="PNG")
    return buf.getvalue()


# ---------------------------------------------------------------- settings


def test_defaults_need_no_api_settings():
    s = load_settings({"HLMEDIA_TTS": "none", "HLMEDIA_VISUALS": "off"})
    assert s.tts.provider == "none" and s.tts.endpoint is None and s.api is None
    assert s.visuals.mode == "off" and s.visuals.endpoint is None


def test_hosted_tts_names_every_missing_variable():
    env = {"HLMEDIA_TTS": "openai_compat", "HLMEDIA_VISUALS": "off", "HLMEDIA_TTS_BASE_URL": "https://api.example/v1"}
    with pytest.raises(ValueError) as err:
        load_settings(env)
    for name in ("HLMEDIA_TTS_API_KEY", "HLMEDIA_TTS_MODEL", "HLMEDIA_TTS_VOICE", "HLMEDIA_API_CONCURRENCY"):
        assert name in str(err.value)


def test_switch_values_are_checked():
    with pytest.raises(ValueError, match="HLMEDIA_VISUALS"):
        load_settings({"HLMEDIA_TTS": "none", "HLMEDIA_VISUALS": "sora"})
    with pytest.raises(ValueError, match="HLMEDIA_TTS"):
        load_settings({"HLMEDIA_VISUALS": "off"})
    with pytest.raises(ValueError, match="HLMEDIA_TTS"):
        load_settings({"HLMEDIA_TTS": "namaa", "HLMEDIA_VISUALS": "off"})  # removed: NAMAA is no longer a voice


def test_api_concurrency_must_be_a_positive_integer():
    env = {"HLMEDIA_TTS": "none", "HLMEDIA_VISUALS": "image", "HLMEDIA_VISUALS_BASE_URL": "u", "HLMEDIA_VISUALS_API_KEY": "k",
           "HLMEDIA_VISUALS_MODEL": "m", "HLMEDIA_API_CONCURRENCY": "0", "HLMEDIA_API_MAX_RETRIES": "2",
           "HLMEDIA_API_TIMEOUT_S": "60"}
    with pytest.raises(ValueError, match="HLMEDIA_API_CONCURRENCY"):
        load_settings(env)


# ---------------------------------------------------------------- TTS


def test_openai_compatible_tts_returns_24khz_float32_in_order():
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        assert request.url.path == "/v1/audio/speech"
        assert request.headers["authorization"] == "Bearer k"
        value = 16384 if body["input"] == "أول" else -16384
        return httpx.Response(200, content=_pcm([value, value]))

    tts = OpenAICompatTts(_client(handler), "https://api.example/v1", "k", "gpt-4o-mini-tts", "alloy", 2, 0, 0.0)
    first, second = tts.synthesize(["أول", "ثاني"])
    assert first.dtype == np.float32 and np.allclose(first, [0.5, 0.5]) and np.allclose(second, [-0.5, -0.5])
    assert all(b["response_format"] == "pcm" and b["voice"] == "alloy" and b["model"] == "gpt-4o-mini-tts" for b in seen)
    assert [b["input"] for b in seen] == ["أول", "ثاني"]  # the plain narration, unchanged
    assert SAMPLE_RATE == 24_000


def test_elevenlabs_tts_asks_for_pcm_24000_with_its_key_header():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/text-to-speech/voice-123"
        assert request.url.params["output_format"] == "pcm_24000"
        assert request.headers["xi-api-key"] == "k" and "authorization" not in request.headers
        assert json.loads(request.content) == {"text": "تحقق من الرمز", "model_id": "eleven_multilingual_v2"}
        return httpx.Response(200, content=_pcm([8192]))

    tts = ElevenLabsTts(_client(handler), "https://api.elevenlabs.io/v1", "k", "eleven_multilingual_v2", "voice-123", 1, 0, 0.0)
    (wave,) = tts.synthesize(["تحقق من الرمز"])
    assert np.allclose(wave, [0.25])


def test_tts_retries_then_raises_with_status_and_body():
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(503, text="busy, try later")

    tts = OpenAICompatTts(_client(handler), "https://api.example/v1", "k", "m", "v", 1, 2, 0.0)
    with pytest.raises(RuntimeError) as err:
        tts.synthesize(["نص"])
    assert calls["n"] == 3 and "503" in str(err.value) and "busy, try later" in str(err.value)


# ---------------------------------------------------------------- visuals


def test_shot_prompt_uses_visual_tags_and_must_not_show():
    prompt = shot_prompt("Courier shows the order code to the cashier", ["courier", "pickup_counter"], ["bag handed over first"])
    assert "Courier shows the order code to the cashier" in prompt
    assert "pickup_counter" in prompt and "Do not show: bag handed over first" in prompt
    assert "no text" in prompt.lower()


def test_image_visual_is_cached_by_prompt_and_size(tmp_path: Path):
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        body = json.loads(request.content)
        assert request.url.path == "/v1/images/generations" and body["size"] == "1024x1536" and body["n"] == 1
        return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(_png_bytes()).decode()}]})

    source = ImageVisuals(_client(handler), "https://api.example/v1", "k", "gpt-image-1", 0, 0.0, tmp_path)
    first = source.generate("a courier at a counter", "portrait", 3.0)
    again = source.generate("a courier at a counter", "portrait", 3.0)
    assert first == again and first.is_file() and first.suffix == ".png" and calls["n"] == 1


def test_video_visual_polls_the_job_then_downloads_the_clip(tmp_path: Path):
    polls = {"n": 0}
    mp4 = _mp4_bytes(tmp_path)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            body = json.loads(request.content)
            assert request.url.path == "/v1/videos" and body["size"] == "1280x720" and body["seconds"] == "4"
            return httpx.Response(200, json={"id": "vid_1", "status": "queued"})
        if request.url.path == "/v1/videos/vid_1":
            polls["n"] += 1
            return httpx.Response(200, json={"id": "vid_1", "status": "completed" if polls["n"] >= 2 else "in_progress"})
        assert request.url.path == "/v1/videos/vid_1/content"
        return httpx.Response(200, content=mp4)

    source = VideoVisuals(_client(handler), "https://api.example/v1", "k", "sora-2", 0, 0.0, tmp_path / "cache", 0.0, 10)
    clip = source.generate("a partner seals a bag", "landscape", 3.5)
    assert clip.suffix == ".mp4" and clip.read_bytes() == mp4 and polls["n"] == 2


def test_a_paid_create_that_may_have_been_taken_is_not_sent_twice(tmp_path: Path):
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(500, text="internal error after accepting")

    source = ImageVisuals(_client(handler), "https://api.example/v1", "k", "gpt-image-1", 3, 0.0, tmp_path)
    with pytest.raises(ApiCallError, match="500"):
        source.generate("x", "portrait", 3.0)
    assert calls["n"] == 1


def test_a_rate_limited_create_is_retried(tmp_path: Path):
    replies = iter([httpx.Response(429, text="slow down"),
                    httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(_png_bytes()).decode()}]})])
    source = ImageVisuals(_client(lambda request: next(replies)), "https://api.example/v1", "k", "m", 2, 0.0, tmp_path)
    assert source.generate("x", "portrait", 3.0).is_file()


def test_a_download_that_is_not_an_image_is_not_cached_and_hides_the_signed_url(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(200, json={"data": [{"url": "https://cdn.example/img.png?sig=SECRET"}]})
        return httpx.Response(200, text="<html>expired</html>")

    source = ImageVisuals(_client(handler), "https://api.example/v1", "k", "m", 0, 0.0, tmp_path)
    with pytest.raises(ApiCallError, match="not an image"):
        source.generate("x", "portrait", 3.0)
    assert list(tmp_path.iterdir()) == []


def test_errors_never_carry_a_signed_query_string():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, text="expired")

    from hlmedia.http import request as http_request
    with pytest.raises(ApiCallError) as err:
        http_request(_client(handler), "GET", "https://cdn.example/clip.mp4?sig=SECRET", {}, None, None, 0, 0.0, "download")
    assert "SECRET" not in str(err.value) and "https://cdn.example/clip.mp4" in str(err.value)


def test_failed_video_job_raises_with_its_error(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(200, json={"id": "vid_2", "status": "queued"})
        return httpx.Response(200, json={"id": "vid_2", "status": "failed", "error": {"message": "policy violation"}})

    source = VideoVisuals(_client(handler), "https://api.example/v1", "k", "sora-2", 0, 0.0, tmp_path, 0.0, 10)
    with pytest.raises(RuntimeError, match="policy violation"):
        source.generate("x", "portrait", 4.0)


# ---------------------------------------------------------------- render


class _ToneTts:
    def __init__(self) -> None:
        self.calls = 0

    def synthesize(self, narrations: list[str]) -> list[np.ndarray]:
        self.calls += 1
        return [np.zeros(SAMPLE_RATE, dtype=np.float32) for _ in narrations]


class _StillVisuals:
    kind = "image"

    def __init__(self, folder: Path) -> None:
        self.folder, self.prompts = folder, []

    def generate(self, prompt: str, orientation: str, seconds: float) -> Path:
        self.prompts.append(prompt)
        path = self.folder / f"still_{len(self.prompts)}.png"
        path.write_bytes(_png_bytes())
        return path


def _spec(missing_clip: str) -> RenderSpec:
    return RenderSpec.model_validate({
        "orientation": "portrait", "language": "ar", "brand_logo": str(LOGO),
        "shots": [
            {"seconds": 3, "clip_file": missing_clip, "on_screen_text": "أظهر الرمز أولًا", "narration": "أظهر الرمز",
             "visual": "Courier shows the order code", "clip_tags": ["courier", "pickup_counter"],
             "must_not_show": ["bag handed over first"]},
            {"seconds": 2, "clip_file": None, "on_screen_text": "تمام", "narration": None,
             "visual": "Branded closing slide", "clip_tags": [], "must_not_show": []},
        ],
    })


def test_visuals_off_keeps_failing_on_a_missing_clip_before_any_tts(tmp_path: Path):
    tts = _ToneTts()
    with pytest.raises(FileNotFoundError, match="CL-X.mp4"):
        render(_spec(str(tmp_path / "CL-X.mp4")), tmp_path / "out", tts, None, 1)
    assert tts.calls == 0


def test_a_missing_clip_becomes_a_generated_shot_and_is_reported(tmp_path: Path):
    visuals = _StillVisuals(tmp_path)
    result = render(_spec(str(tmp_path / "CL-X.mp4")), tmp_path / "out", _ToneTts(), visuals, 2)
    assert result.generated_shots == [0]
    assert Path(result.video).is_file() and result.duration_s >= 5.0
    assert "Do not show: bag handed over first" in visuals.prompts[0]


def test_no_voice_renders_silent_shots_with_their_captions(tmp_path: Path):
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(_mp4_bytes(tmp_path))
    result = render(_spec(str(clip)), tmp_path / "out", None, None, 1)
    assert Path(result.video).is_file() and result.generated_shots == [] and result.duration_s == 5.0


def test_a_human_clip_wins_over_generation(tmp_path: Path):
    clip = tmp_path / "CL-X.mp4"
    visuals = _StillVisuals(tmp_path)
    render(_spec(str(tmp_path / "missing.mp4")), tmp_path / "first", _ToneTts(), visuals, 2)  # makes a real mp4 to reuse
    (tmp_path / "first" / "shot_1.mp4").rename(clip)
    visuals.prompts.clear()
    result = render(_spec(str(clip)), tmp_path / "out", _ToneTts(), visuals, 2)
    assert result.generated_shots == [] and visuals.prompts == []
