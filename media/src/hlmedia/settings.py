"""Provider switches for `hlmedia render`, read from HLMEDIA_* environment variables.

web spawns `hlmedia` with its own environment, so `web/.env.local` is the one place to switch.
Defaults: HLMEDIA_TTS=none (silent: the on-screen text carries the lesson, as the generator prompt
requires) and HLMEDIA_VISUALS=off (human-made clips only). A hosted provider is switched on per step;
every setting it needs is required and a missing one is named in the error.
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal, cast, get_args

TtsProvider = Literal["none", "openai_compat", "elevenlabs"]
VisualsMode = Literal["off", "image", "video"]


@dataclass(frozen=True)
class Endpoint:
    base_url: str
    api_key: str
    model: str


@dataclass(frozen=True)
class ApiLimits:
    concurrency: int  # requests in flight per render (TTS shots, generated visuals)
    max_retries: int
    timeout_s: float


@dataclass(frozen=True)
class TtsSettings:
    provider: TtsProvider
    endpoint: Endpoint | None  # None when none
    voice: str  # OpenAI-compatible voice name or ElevenLabs voice_id; "" when none


@dataclass(frozen=True)
class VisualsSettings:
    mode: VisualsMode
    endpoint: Endpoint | None  # None when off


@dataclass(frozen=True)
class MediaSettings:
    tts: TtsSettings
    visuals: VisualsSettings
    api: ApiLimits | None  # None when no hosted provider is switched on


def _choice(env: Mapping[str, str], name: str, allowed: tuple[str, ...]) -> str:
    value = env.get(name, "")
    if value not in allowed:
        raise ValueError(f"{name} must be one of {' | '.join(allowed)}, got {value!r} (set it in web/.env.local)")
    return value


def _positive_int(raw: str, name: str) -> int:
    if not raw.isdigit() or int(raw) < 1:
        raise ValueError(f"{name} must be a positive integer, got {raw!r}")
    return int(raw)


def load_settings(env: Mapping[str, str]) -> MediaSettings:
    """Validates every switch at once, so one run lists every missing variable."""
    tts_provider = cast(TtsProvider, _choice(env, "HLMEDIA_TTS", get_args(TtsProvider)))
    visuals_mode = cast(VisualsMode, _choice(env, "HLMEDIA_VISUALS", get_args(VisualsMode)))
    needed: list[str] = []
    if tts_provider != "none":
        needed += ["HLMEDIA_TTS_BASE_URL", "HLMEDIA_TTS_API_KEY", "HLMEDIA_TTS_MODEL", "HLMEDIA_TTS_VOICE"]
    if visuals_mode != "off":
        needed += ["HLMEDIA_VISUALS_BASE_URL", "HLMEDIA_VISUALS_API_KEY", "HLMEDIA_VISUALS_MODEL"]
    if needed:
        needed += ["HLMEDIA_API_CONCURRENCY", "HLMEDIA_API_MAX_RETRIES", "HLMEDIA_API_TIMEOUT_S"]
    missing = [n for n in needed if env.get(n, "") == ""]
    if missing:
        raise ValueError(f"HLMEDIA_TTS={tts_provider} / HLMEDIA_VISUALS={visuals_mode} need {', '.join(missing)} "
                         "(see web/.env.example)")

    def endpoint(prefix: str) -> Endpoint:
        return Endpoint(env[f"{prefix}_BASE_URL"].rstrip("/"), env[f"{prefix}_API_KEY"], env[f"{prefix}_MODEL"])

    api = None
    if needed:
        retries = env["HLMEDIA_API_MAX_RETRIES"]
        if not retries.isdigit():
            raise ValueError(f"HLMEDIA_API_MAX_RETRIES must be a whole number >= 0, got {retries!r}")
        try:
            timeout = float(env["HLMEDIA_API_TIMEOUT_S"])
        except ValueError as e:
            raise ValueError(f"HLMEDIA_API_TIMEOUT_S must be seconds, got {env['HLMEDIA_API_TIMEOUT_S']!r}") from e
        api = ApiLimits(_positive_int(env["HLMEDIA_API_CONCURRENCY"], "HLMEDIA_API_CONCURRENCY"), int(retries), timeout)
    return MediaSettings(
        tts=TtsSettings(tts_provider, None if tts_provider == "none" else endpoint("HLMEDIA_TTS"),
                        "" if tts_provider == "none" else env["HLMEDIA_TTS_VOICE"]),
        visuals=VisualsSettings(visuals_mode, None if visuals_mode == "off" else endpoint("HLMEDIA_VISUALS")),
        api=api,
    )
