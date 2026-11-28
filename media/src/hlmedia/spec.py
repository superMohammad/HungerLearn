"""Input and output contracts of `hlmedia render` (mirrored in web/src/lib/media.ts)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class Shot(BaseModel):
    seconds: float = Field(ge=2, le=8, description="Planned on-screen time (the generator plans 3-7 s)")
    clip_file: str | None = Field(description="Library clip (media/clips/*.mp4), or null for a branded slide")
    on_screen_text: str = Field(min_length=1, description="Overlay caption, 8 words or fewer, plain letters")
    narration: str | None = Field(description="Arabic line for the hosted voice (HLMEDIA_TTS), or null for a silent shot")
    visual: str = Field(min_length=5, description="What the shot shows; the prompt when its clip is generated")
    clip_tags: list[str] = Field(description="Tags of the catalogued library clip ([] for a slide)")
    must_not_show: list[str] = Field(description="Facts that must not appear; the negative part of a generated prompt")


class RenderSpec(BaseModel):
    orientation: Literal["portrait", "landscape"]  # courier = phone (portrait), partner = tablet (landscape)
    language: Literal["ar", "en"]
    brand_logo: str
    shots: list[Shot] = Field(min_length=1, max_length=4)


class RenderResult(BaseModel):
    video: str
    duration_s: float
    generated_shots: list[int] = Field(description="Indexes of shots whose visual a hosted API made (HLMEDIA_VISUALS)")
