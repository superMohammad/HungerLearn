"""Hosted vision OCR: any OpenAI-compatible /chat/completions model that accepts images
(OpenAI, Gemini's OpenAI endpoint, OpenRouter, vLLM serving a vision model, ...).

Each page image goes as a base64 data URL with the same instruction Ovis uses. A failed page is
returned as `ok=False` with the status and response body, so the graph records it as an issue and
the version becomes incomplete instead of crashing (the OCRAdapter contract).
"""
from __future__ import annotations

import base64
from pathlib import Path

import httpx

from docproc.http_retry import ApiCallError, post_json
from docproc.ocr.base import PLAIN_OCR_PROMPT, OCRPageRequest, OCRPageResult

# Formats every major vision API accepts as-is; anything else (TIFF, BMP) is converted to PNG first.
DIRECT_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def _data_url(path: Path) -> str:
    mime = DIRECT_MIME.get(path.suffix.lower())
    if mime is not None:
        raw = path.read_bytes()
    else:
        import pymupdf

        raw, mime = pymupdf.Pixmap(str(path)).tobytes("png"), "image/png"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


class OpenAIVisionOCR:
    name = "openai_compat_vision"

    def __init__(self, client: httpx.Client, base_url: str, model: str, api_key: str, max_retries: int,
                 backoff_s: float) -> None:
        self.client, self.url, self.model = client, base_url.rstrip("/") + "/chat/completions", model
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.max_retries, self.backoff_s = max_retries, backoff_s
        self.engine = f"{self.name}:{model}"

    def ocr_page(self, req: OCRPageRequest) -> OCRPageResult:
        if req.image_path is None:
            return OCRPageResult(ok=False, error="no page image", engine=self.engine)
        body = {
            "model": self.model,
            "temperature": 0,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": PLAIN_OCR_PROMPT},
                {"type": "image_url", "image_url": {"url": _data_url(req.image_path)}},
            ]}],
        }
        what = f"vision OCR model={self.model} document={req.document_id} version={req.version_id} page={req.page}"
        try:
            data = post_json(self.client, self.url, body, self.headers, self.max_retries, self.backoff_s, what)
            text = str(data["choices"][0]["message"]["content"] or "").strip()
        except ApiCallError as e:
            return OCRPageResult(ok=False, error=str(e), engine=self.engine)
        except (KeyError, IndexError, TypeError) as e:
            return OCRPageResult(ok=False, error=f"{what}: unexpected response shape ({e!r})", engine=self.engine)
        return OCRPageResult(ok=bool(text), text=text, error="" if text else "empty", engine=self.engine)
