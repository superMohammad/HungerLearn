import httpx

from docproc.config import Settings
from docproc.ocr.base import OCRAdapter, OCRPageRequest, OCRPageResult
from docproc.ocr.json_import import JsonImportOCR
from docproc.ocr.null import NullOCR


def make_ocr(settings: Settings, ocr_json: str | None = None) -> OCRAdapter:
    path = ocr_json or settings.ocr_json
    if settings.ocr == "json_import":
        return JsonImportOCR(path) if path else NullOCR()
    if settings.ocr == "openai_compat_vision":
        from docproc.ocr.openai_vision import OpenAIVisionOCR

        missing = [f"DOCPROC_{f.upper()}" for f in ("ocr_base_url", "ocr_model", "ocr_api_key") if not getattr(settings, f)]
        if missing:
            raise ValueError(f"DOCPROC_OCR=openai_compat_vision needs {', '.join(missing)} (see .env.example)")
        return OpenAIVisionOCR(httpx.Client(timeout=settings.llm_timeout_s), settings.ocr_base_url, settings.ocr_model,
                               settings.ocr_api_key, settings.llm_max_retries, settings.api_backoff_s)
    if settings.ocr == "ovis":
        if settings.ocr_concurrency != 1:  # one GPU model: pages from several threads would share it unsafely
            raise ValueError(f"DOCPROC_OCR=ovis runs one page at a time; set DOCPROC_OCR_CONCURRENCY=1 "
                             f"(got {settings.ocr_concurrency})")
        from docproc.ocr.ovis import OvisOCR

        return OvisOCR(settings.ovis_model)
    return NullOCR()


__all__ = ["OCRAdapter", "OCRPageRequest", "OCRPageResult", "JsonImportOCR", "NullOCR", "make_ocr"]
