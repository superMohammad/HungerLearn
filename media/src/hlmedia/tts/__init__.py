"""Narration providers. NAMAA (local GPU, Najdi) is the default; hosted APIs are a switch away.

Every provider returns one mono float32 waveform at SAMPLE_RATE per narration, in input order,
so the rest of the render never knows which one spoke. CATT tashkeel belongs to NAMAA only:
hosted voices get the plain text.
"""
from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Protocol

import httpx
import numpy as np

from hlmedia.settings import MediaSettings

SAMPLE_RATE = 24_000
# Seconds before the first retry of a hosted call; doubled per retry (see hlmedia.http).
API_BACKOFF_S = 2.0


class Tts(Protocol):
    def synthesize(self, narrations: list[str]) -> list[np.ndarray]: ...

    def release(self) -> None: ...


def pcm16_to_float(raw: bytes) -> np.ndarray:
    """Little-endian signed 16-bit PCM (what both hosted APIs return at 24 kHz) to float32 in [-1, 1)."""
    if len(raw) == 0 or len(raw) % 2 != 0:
        raise RuntimeError(f"TTS returned {len(raw)} bytes, not 16-bit PCM audio")
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def synthesize_parallel(speak: Callable[[str], np.ndarray], narrations: list[str], concurrency: int) -> list[np.ndarray]:
    """Calls `speak` for every narration with at most `concurrency` in flight; results keep input order."""
    if not narrations:
        raise ValueError("synthesize() needs at least one narration")
    with ThreadPoolExecutor(max_workers=min(concurrency, len(narrations))) as pool:
        return list(pool.map(speak, narrations))


def make_tts(settings: MediaSettings) -> Tts:
    if settings.tts.provider == "namaa":
        from hlmedia.tts.namaa import NamaaTts  # imports torch and the model code only when NAMAA speaks

        return NamaaTts()
    endpoint, api = settings.tts.endpoint, settings.api
    if endpoint is None or api is None:
        raise ValueError(f"HLMEDIA_TTS={settings.tts.provider} has no endpoint settings")
    client = httpx.Client(timeout=api.timeout_s)
    if settings.tts.provider == "openai_compat":
        from hlmedia.tts.openai_compat import OpenAICompatTts

        return OpenAICompatTts(client, endpoint.base_url, endpoint.api_key, endpoint.model, settings.tts.voice,
                               api.concurrency, api.max_retries, API_BACKOFF_S)
    from hlmedia.tts.elevenlabs import ElevenLabsTts

    return ElevenLabsTts(client, endpoint.base_url, endpoint.api_key, endpoint.model, settings.tts.voice,
                         api.concurrency, api.max_retries, API_BACKOFF_S)
