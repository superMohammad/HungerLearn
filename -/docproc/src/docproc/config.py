"""Application settings, read from DOCPROC_* environment variables or a .env file."""
from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


OcrEngine = Literal["json_import", "ovis", "openai_compat_vision", "null"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="DOCPROC_", env_file=".env", extra="ignore")

    # Storage
    backend: Literal["sqlite", "postgres"] = "sqlite"
    sqlite_path: str = "data/docproc.sqlite3"
    pg_dsn: str = "postgresql://docproc:docproc@localhost:5432/docproc"

    # Clause-extraction LLM
    llm: Literal["fixture", "openai_compat", "anthropic"] = "fixture"
    llm_model: str = "gpt-4o-mini"
    llm_base_url: str = "https://api.openai.com/v1"  # e.g. http://localhost:11434/v1 for Ollama
    llm_api_key: str = ""
    llm_reasoning_effort: str = ""  # openai_compat only; "none" disables thinking (Gemma 4 / Qwen on Ollama)
    anthropic_api_key: str = ""
    llm_timeout_s: float = 120.0
    llm_max_retries: int = 2
    # Context window of the LLM server. Must match it (e.g. OLLAMA_CONTEXT_LENGTH / the model's num_ctx):
    # Ollama silently truncates longer prompts, so pairs that would not fit are sent to review instead.
    # Default: the owner's gemma4 server (32768). A smaller server sets DOCPROC_LLM_CONTEXT_TOKENS to match.
    llm_context_tokens: int = 32768
    # Sections extracted in parallel. 1 for a local server (Ollama runs one request at a time anyway);
    # raise it for a hosted API, up to the provider's rate limit.
    llm_concurrency: int = Field(default=1, ge=1)

    # Change judge: decides whether a matched v1/v2 clause pair changed (one call per reworded pair)
    change_max_output_tokens: int = 512
    # Sent as reasoning_effort on every judge call (openai_compat). "none" keeps thinking models (Gemma 4)
    # from spending the output budget on reasoning, independent of llm_reasoning_effort for extraction.
    change_reasoning_effort: str = "none"

    # Embeddings (BGE-M3 dense, 1024-d)
    # embeddinggemma: google/embeddinggemma-2 via sentence-transformers (set embedding_dim=768)
    # openai_compat: any hosted POST {embedding_base_url}/embeddings; sends dimensions=embedding_dim (768 keeps
    # the pgvector column). Vectors are stored per model_id, so a switch re-embeds instead of mixing models.
    embeddings: Literal["ollama", "st_cpu", "embeddinggemma", "openai_compat", "fixture"] = "ollama"
    embedding_model: str = "bge-m3"  # Ollama tag or HF id; st_cpu uses BAAI/bge-m3
    embedding_dim: int = 1024
    embedding_device: str = "cpu"  # embeddinggemma only: cpu | cuda
    embedding_batch_size: int = 4
    embedding_base_url: str = ""  # openai_compat only, e.g. https://api.openai.com/v1
    embedding_api_key: str = ""  # openai_compat only
    ollama_url: str = "http://localhost:11434"

    # OCR
    ocr: OcrEngine = "json_import"
    ocr_json: str = ""  # path to OCR JSON (keyed by version_id -> page number)
    ovis_model: str = "ATH-MaaS/OvisOCR3"
    # openai_compat_vision: any hosted vision chat model reads each scanned page image
    ocr_base_url: str = ""
    ocr_model: str = ""
    ocr_api_key: str = ""
    # Pages OCR'd in parallel. Keep 1 for ovis (one page at a time keeps GPU memory flat).
    ocr_concurrency: int = Field(default=1, ge=1)

    # Hosted API calls (embeddings, vision OCR): seconds before the first retry, doubled per retry
    api_backoff_s: float = Field(default=1.0, ge=0)

    # PDF text probe
    min_page_chars: int = 40
    min_letter_ratio: float = 0.5

    # Matching thresholds
    cosine_candidate: float = 0.72
    lexical_same_identity: float = 0.55
    anchored_lexical_min: float = 0.30
    ambiguity_margin: float = 0.03
    top_k: int = 5


@lru_cache
def get_settings() -> Settings:
    return Settings()
