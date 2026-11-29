"""Hosted API providers (embeddings, vision OCR) and bounded concurrency, with mocked HTTP only."""
from __future__ import annotations

import base64
import json
import threading
import time
from pathlib import Path

import httpx
import numpy as np
import pytest

from docproc.concurrency import map_ordered
from docproc.config import Settings
from docproc.embeddings import OpenAICompatEmbedder, make_embedder
from docproc.llm.openai_compat import OpenAICompatExtractor
from docproc.models import Block, Section
from docproc.ocr import OCRPageRequest, make_ocr
from docproc.ocr.base import PLAIN_OCR_PROMPT
from docproc.ocr.openai_vision import OpenAIVisionOCR
from docproc.storage.sqlite import SqliteRepository
from tests.conftest import run_pair


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


# ---------------------------------------------------------------- embeddings


def test_embedder_batches_sends_dimensions_and_normalizes():
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        assert request.url.path == "/v1/embeddings"
        assert request.headers["authorization"] == "Bearer k"
        # Out of order on purpose: the adapter must sort by "index".
        data = [{"index": i, "embedding": [3.0, 4.0, 0.0]} for i in reversed(range(len(body["input"])))]
        return httpx.Response(200, json={"data": data})

    emb = OpenAICompatEmbedder(_client(handler), "https://api.example/v1/", "text-embedding-3-small", "k", 3, 2, 0, 0.0)
    vectors = emb.embed(["a", "b", "c"])
    assert [len(b["input"]) for b in seen] == [2, 1]
    assert all(b["dimensions"] == 3 and b["model"] == "text-embedding-3-small" for b in seen)
    assert vectors.shape == (3, 3)
    assert np.allclose(vectors[0], [0.6, 0.8, 0.0])
    assert emb.model_id == "openai_compat:text-embedding-3-small:3"


def test_embedder_empty_input_makes_no_request():
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("no request expected")

    emb = OpenAICompatEmbedder(_client(handler), "https://api.example/v1", "m", "k", 4, 8, 0, 0.0)
    assert emb.embed([]).shape == (0, 4)


def test_embedder_retries_then_raises_with_status_and_body():
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(503, text="upstream overloaded")

    emb = OpenAICompatEmbedder(_client(handler), "https://api.example/v1", "m", "k", 4, 8, 2, 0.0)
    with pytest.raises(RuntimeError) as err:
        emb.embed(["x"])
    assert calls["n"] == 3
    assert "503" in str(err.value) and "upstream overloaded" in str(err.value) and "model=m" in str(err.value)


def test_embedder_rejects_wrong_dimension():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 0.0]}]})

    emb = OpenAICompatEmbedder(_client(handler), "https://api.example/v1", "m", "k", 768, 8, 0, 0.0)
    with pytest.raises(RuntimeError, match="768"):
        emb.embed(["x"])


def test_make_embedder_requires_api_settings():
    s = Settings(_env_file=None, embeddings="openai_compat", embedding_model="m", embedding_base_url="", embedding_api_key="k")
    with pytest.raises(ValueError, match="DOCPROC_EMBEDDING_BASE_URL"):
        make_embedder(s)


# ---------------------------------------------------------------- vision OCR


def test_vision_ocr_sends_base64_image_and_returns_text(tmp_path: Path):
    png = tmp_path / "page.png"
    png.write_bytes(b"\x89PNG\r\n\x1a\nfake")

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.url.path == "/v1/chat/completions"
        content = body["messages"][0]["content"]
        assert content[0] == {"type": "text", "text": PLAIN_OCR_PROMPT}
        url = content[1]["image_url"]["url"]
        assert url == "data:image/png;base64," + base64.b64encode(png.read_bytes()).decode()
        return httpx.Response(200, json={"choices": [{"message": {"content": "  # البند 1\nنص  "}}]})

    ocr = OpenAIVisionOCR(_client(handler), "https://api.example/v1", "vision-model", "k", 0, 0.0)
    res = ocr.ocr_page(OCRPageRequest("d", "v", 1, png, image_path=png))
    assert res.ok and res.text == "# البند 1\nنص" and res.engine == "openai_compat_vision:vision-model"


def test_vision_ocr_failure_is_a_page_issue_with_status_and_body(tmp_path: Path):
    png = tmp_path / "page.png"
    png.write_bytes(b"\x89PNG\r\n\x1a\nfake")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, text="rate limited")

    ocr = OpenAIVisionOCR(_client(handler), "https://api.example/v1", "vision-model", "k", 1, 0.0)
    res = ocr.ocr_page(OCRPageRequest("d", "v", 3, png, image_path=png))
    assert not res.ok and "429" in res.error and "rate limited" in res.error


def test_make_ocr_requires_api_settings():
    s = Settings(_env_file=None, ocr="openai_compat_vision", ocr_base_url="https://api.example/v1", ocr_model="", ocr_api_key="k")
    with pytest.raises(ValueError, match="DOCPROC_OCR_MODEL"):
        make_ocr(s)


# ---------------------------------------------------------------- concurrency


def test_map_ordered_keeps_order_and_bounds_parallelism():
    active = {"now": 0, "max": 0}
    lock = threading.Lock()

    def work(i: int) -> int:
        with lock:
            active["now"] += 1
            active["max"] = max(active["max"], active["now"])
        time.sleep(0.01 * (5 - i % 5))
        with lock:
            active["now"] -= 1
        return i * 10

    assert map_ordered(work, list(range(12)), 3) == [i * 10 for i in range(12)]
    assert active["max"] == 3


def test_map_ordered_raises_the_first_error():
    def work(i: int) -> int:
        if i == 2:
            raise ValueError("boom 2")
        return i

    with pytest.raises(ValueError, match="boom 2"):
        map_ordered(work, [0, 1, 2, 3], 2)


def test_map_ordered_rejects_a_limit_below_one():
    with pytest.raises(ValueError, match="limit"):
        map_ordered(lambda i: i, [1], 0)


def test_concurrent_extraction_equals_sequential(make_app, fixtures_dir, tmp_path):
    sequential = make_app()
    _, r_seq = run_pair(sequential, fixtures_dir / "policy_v1.pdf", fixtures_dir / "policy_v2.pdf")
    parallel = make_app(repo=SqliteRepository(str(tmp_path / "parallel.sqlite3")))
    parallel.settings = parallel.settings.model_copy(update={"llm_concurrency": 4, "ocr_concurrency": 4})
    _, r_par = run_pair(parallel, fixtures_dir / "policy_v1.pdf", fixtures_dir / "policy_v2.pdf")
    assert r_par.summary == r_seq.summary
    assert [(c.status, c.stable_id) for c in r_par.clauses] == [(c.status, c.stable_id) for c in r_seq.clauses]


# ---------------------------------------------------------------- extraction LLM under load


def _section() -> Section:
    return Section(section_id="s1", heading_path=["1. Pickup"], heading="1. Pickup",
                   blocks=[Block(text="Show the order code before taking the bag.", index=0, page=1)])


def test_extractor_backs_off_on_a_rate_limit_then_succeeds(monkeypatch):
    sleeps: list[float] = []
    monkeypatch.setattr("docproc.http_retry.time.sleep", sleeps.append)
    replies = iter([httpx.Response(429, text="slow down"), httpx.Response(429, text="slow down"),
                    httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"clauses": []})}}]})])
    extractor = OpenAICompatExtractor("https://api.example/v1", "m", "k", 30.0, 2, "", 1.5)
    extractor.transport = httpx.MockTransport(lambda request: next(replies))
    assert extractor.extract(_section()) == []
    assert sleeps == [1.5, 3.0]


def test_extractor_raises_with_status_body_and_section_after_retries():
    extractor = OpenAICompatExtractor("https://api.example/v1", "m", "k", 30.0, 1, "", 0.0)
    extractor.transport = httpx.MockTransport(lambda request: httpx.Response(503, text="overloaded"))
    with pytest.raises(RuntimeError) as err:
        extractor.extract(_section())
    assert "503" in str(err.value) and "overloaded" in str(err.value) and "section=s1" in str(err.value)


def test_ovis_cannot_run_pages_in_parallel():
    s = Settings(_env_file=None, ocr="ovis", ocr_concurrency=2)
    with pytest.raises(ValueError, match="DOCPROC_OCR_CONCURRENCY"):
        make_ocr(s)
