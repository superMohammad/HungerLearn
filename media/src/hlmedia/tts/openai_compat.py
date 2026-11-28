"""Hosted narration over any OpenAI-compatible POST /audio/speech (OpenAI, gateways, self-hosted servers).

Asks for `response_format=pcm`: raw 16-bit mono PCM at 24 kHz, the rate the render uses.
"""
from __future__ import annotations

import httpx
import numpy as np

from hlmedia.http import request
from hlmedia.tts import pcm16_to_float, synthesize_parallel


class OpenAICompatTts:
    def __init__(self, client: httpx.Client, base_url: str, api_key: str, model: str, voice: str, concurrency: int,
                 max_retries: int, backoff_s: float) -> None:
        self.client, self.url = client, base_url.rstrip("/") + "/audio/speech"
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.model, self.voice, self.concurrency = model, voice, concurrency
        self.max_retries, self.backoff_s = max_retries, backoff_s

    def _speak(self, text: str) -> np.ndarray:
        body = {"model": self.model, "voice": self.voice, "input": text, "response_format": "pcm"}
        what = f"TTS model={self.model} voice={self.voice} chars={len(text)}"
        r = request(self.client, "POST", self.url, self.headers, body, None, self.max_retries, self.backoff_s, what)
        return pcm16_to_float(r.content)

    def synthesize(self, narrations: list[str]) -> list[np.ndarray]:
        return synthesize_parallel(self._speak, narrations, self.concurrency)

    def release(self) -> None:
        """Nothing to free: the model runs at the provider."""
