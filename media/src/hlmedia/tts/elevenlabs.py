"""Hosted narration with ElevenLabs POST /text-to-speech/{voice_id} (e.g. eleven_multilingual_v2).

Asks for `output_format=pcm_24000`: raw 16-bit mono PCM at 24 kHz. Auth is the `xi-api-key` header.
A cloned voice (e.g. from a Najdi reference recording you have the rights to) is just another voice_id.
"""
from __future__ import annotations

import httpx
import numpy as np

from hlmedia.http import request
from hlmedia.tts import pcm16_to_float, synthesize_parallel


class ElevenLabsTts:
    def __init__(self, client: httpx.Client, base_url: str, api_key: str, model: str, voice_id: str, concurrency: int,
                 max_retries: int, backoff_s: float) -> None:
        self.client, self.url = client, f"{base_url.rstrip('/')}/text-to-speech/{voice_id}"
        self.headers = {"xi-api-key": api_key}
        self.model, self.voice_id, self.concurrency = model, voice_id, concurrency
        self.max_retries, self.backoff_s = max_retries, backoff_s

    def _speak(self, text: str) -> np.ndarray:
        body = {"text": text, "model_id": self.model}
        what = f"ElevenLabs TTS model={self.model} voice={self.voice_id} chars={len(text)}"
        r = request(self.client, "POST", self.url, self.headers, body, {"output_format": "pcm_24000"},
                    self.max_retries, self.backoff_s, what)
        return pcm16_to_float(r.content)

    def synthesize(self, narrations: list[str]) -> list[np.ndarray]:
        return synthesize_parallel(self._speak, narrations, self.concurrency)

    def release(self) -> None:
        """Nothing to free: the model runs at the provider."""
