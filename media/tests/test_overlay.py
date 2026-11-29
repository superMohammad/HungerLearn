"""The on-screen text font covers the lesson's script: Latin captions never render as tofu boxes."""
from __future__ import annotations

from pathlib import Path
from typing import Literal

import pytest
from PIL import Image, ImageDraw, ImageFont

from hlmedia import overlay
from hlmedia.overlay import FONT_ARABIC_BOLD, _font, render_overlay, text_font

# A private-use code point no font maps, so it always draws the font's .notdef glyph.
UNMAPPED = "\U0010fffd"


def _glyph(font: ImageFont.FreeTypeFont, char: str) -> bytes:
    img = Image.new("L", (128, 128), 0)
    ImageDraw.Draw(img).text((16, 16), char, font=font, fill=255)
    return img.tobytes()


def _is_notdef(font: ImageFont.FreeTypeFont, char: str) -> bool:
    return _glyph(font, char) == _glyph(font, UNMAPPED)


def test_english_text_uses_a_font_with_latin_glyphs() -> None:
    font = text_font("en", 64)
    missing = [c for c in "Wait at the pickup point 10 min" if not c.isspace() and _is_notdef(font, c)]
    assert missing == []


def test_arabic_text_keeps_the_arabic_font() -> None:
    font = text_font("ar", 64)
    missing = [c for c in "انتظر عند نقطة الاستلام" if not c.isspace() and _is_notdef(font, c)]
    assert missing == []


def test_the_detector_sees_tofu() -> None:
    """Control: the Arabic font has no Latin letters, so "W" must count as .notdef (the original bug)."""
    assert _is_notdef(_font(FONT_ARABIC_BOLD, 64), "W")


def test_render_overlay_draws_english_text_with_the_english_font(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[str] = []
    real = overlay.text_font

    def spy(language: Literal["ar", "en"], size: int) -> ImageFont.FreeTypeFont:
        asked.append(language)
        return real(language, size)

    logo = tmp_path / "logo.png"
    Image.new("RGBA", (40, 20), (255, 0, 0, 255)).save(logo)
    monkeypatch.setattr(overlay, "text_font", spy)
    render_overlay((360, 640), logo, "Wait at the pickup point", "en", tmp_path / "out.png")
    assert asked == ["en"]
