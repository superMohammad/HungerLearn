"""The on-screen text font covers the lesson's script: Latin captions never render as tofu boxes."""
from __future__ import annotations

from PIL import Image, ImageDraw, ImageFont

from hlmedia.overlay import text_font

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
