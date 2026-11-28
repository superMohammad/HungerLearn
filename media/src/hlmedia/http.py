"""Hosted API calls with retries: a structured warning per failed attempt, then the last error."""
from __future__ import annotations

import logging
import time

import httpx

log = logging.getLogger("hlmedia.http")

# Transient overload; any other 4xx (bad key, bad request, content policy) will not heal on retry.
RETRYABLE_STATUS = frozenset({408, 409, 425, 429, 500, 502, 503, 504})
BODY_CHARS = 500
MAX_BACKOFF_S = 30.0


class ApiCallError(RuntimeError):
    """A hosted call failed after its retries; the message names the call, URL, status and response body."""


def request(client: httpx.Client, method: str, url: str, headers: dict[str, str], json_body: dict | None,
            params: dict[str, str] | None, max_retries: int, backoff_s: float, what: str) -> httpx.Response:
    """Returns the first 2xx response. Never puts the request body (narration, prompts) or headers (keys) in errors."""
    last = ""
    attempts = 0
    for attempt in range(1, max_retries + 2):
        attempts = attempt
        try:
            r = client.request(method, url, headers=headers, json=json_body, params=params)
        except httpx.HTTPError as e:
            last = f"{type(e).__name__}: {e}"
        else:
            if r.status_code < 400:
                return r
            last = f"status {r.status_code}: {r.text[:BODY_CHARS]}"
            if r.status_code not in RETRYABLE_STATUS:
                break
        if attempt <= max_retries:
            log.warning("hosted API call failed, retrying", extra={"call": what, "url": url, "attempt": attempt, "error": last})
            time.sleep(min(backoff_s * 2 ** (attempt - 1), MAX_BACKOFF_S))
    raise ApiCallError(f"{what} failed at {url} after {attempts} attempt(s): {last}")


def json_of(r: httpx.Response, what: str) -> dict:
    try:
        data = r.json()
    except ValueError as e:
        raise ApiCallError(f"{what}: response is not JSON ({e}): {r.text[:BODY_CHARS]}") from e
    if not isinstance(data, dict):
        raise ApiCallError(f"{what}: expected a JSON object, got {r.text[:BODY_CHARS]}")
    return data
