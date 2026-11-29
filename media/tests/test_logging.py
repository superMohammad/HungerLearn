"""hlmedia's log lines: structured extras are printed, and httpx never prints a signed URL's token."""
from __future__ import annotations

import logging

import httpx
import pytest

from hlmedia.cli import configure_logging


def test_httpx_info_lines_with_signed_urls_are_not_logged(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging()
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=b"png"))
    with httpx.Client(transport=transport) as client:
        client.get("https://cdn.example.com/image.png?sig=SECRET-TOKEN")
    assert "SECRET-TOKEN" not in capsys.readouterr().err


def test_extra_fields_are_printed_as_json(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging()
    logging.getLogger("hlmedia.http").warning("api call failed, retrying", extra={"call": "tts", "attempt": 2})
    err = capsys.readouterr().err
    assert '"call": "tts"' in err and '"attempt": 2' in err
