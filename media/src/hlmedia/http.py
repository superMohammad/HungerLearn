"""Hosted API calls with retries: a structured warning per failed attempt, then the last error."""
from __future__ import annotations

import logging
import time

import httpx

log = logging.getLogger("hlmedia.http")

# Transient overload; any other 4xx (bad key, bad request, content policy) will not heal on retry.
RETRYABLE_STATUS = frozenset({408, 409, 425, 429, 500, 502, 503, 504})
# A paid create (image, video job) is retried only when the provider certainly did not take it:
# rate-limited or unavailable, or the connection never opened. A read timeout, 409 or 5xx after the
# request went out may already be a billed job, so it is raised instead of sent twice.
CREATE_RETRYABLE_STATUS = frozenset({429, 503})
NOT_SENT_ERRORS: tuple[type[httpx.HTTPError], ...] = (httpx.ConnectError, httpx.ConnectTimeout)
BODY_CHARS = 500
MAX_BACKOFF_S = 30.0


class ApiCallError(RuntimeError):
    """A hosted call failed after its retries; the message names the call, URL, status and response body."""


def _safe_url(url: str) -> str:
    """Signed download links carry their token in the query string: never put it in a log or error."""
    return url.split("?", 1)[0]


def _send(client: httpx.Client, method: str, url: str, headers: dict[str, str], json_body: dict | None,
          params: dict[str, str] | None, max_retries: int, backoff_s: float, what: str,
          retry_status: frozenset[int], retry_errors: tuple[type[httpx.HTTPError], ...]) -> httpx.Response:
    last = ""
    attempts = 0
    for attempt in range(1, max_retries + 2):
        attempts = attempt
        try:
            r = client.request(method, url, headers=headers, json=json_body, params=params)
        except httpx.HTTPError as e:
            last = f"{type(e).__name__}: {e}"
            if not isinstance(e, retry_errors):
                break
        else:
            if r.status_code < 400:
                return r
            last = f"status {r.status_code}: {r.text[:BODY_CHARS]}"
            if r.status_code not in retry_status:
                break
        if attempt <= max_retries:
            log.warning("hosted API call failed, retrying",
                        extra={"call": what, "url": _safe_url(url), "attempt": attempt, "error": last})
            time.sleep(min(backoff_s * 2 ** (attempt - 1), MAX_BACKOFF_S))
    raise ApiCallError(f"{what} failed at {_safe_url(url)} after {attempts} attempt(s): {last}")


def request(client: httpx.Client, method: str, url: str, headers: dict[str, str], json_body: dict | None,
            params: dict[str, str] | None, max_retries: int, backoff_s: float, what: str) -> httpx.Response:
    """A call that is safe to repeat (TTS, status polls, downloads): every transient failure is retried.

    Returns the first 2xx response. Never puts the request body (narration, prompts) or headers (keys) in errors.
    """
    return _send(client, method, url, headers, json_body, params, max_retries, backoff_s, what,
                 RETRYABLE_STATUS, (httpx.HTTPError,))


def create(client: httpx.Client, url: str, headers: dict[str, str], json_body: dict, max_retries: int,
           backoff_s: float, what: str) -> httpx.Response:
    """A paid POST that makes something (an image, a video job): retried only when it certainly was not taken."""
    return _send(client, "POST", url, headers, json_body, None, max_retries, backoff_s, what,
                 CREATE_RETRYABLE_STATUS, NOT_SENT_ERRORS)


def json_of(r: httpx.Response, what: str) -> dict:
    try:
        data = r.json()
    except ValueError as e:
        raise ApiCallError(f"{what}: response is not JSON ({e}): {r.text[:BODY_CHARS]}") from e
    if not isinstance(data, dict):
        raise ApiCallError(f"{what}: expected a JSON object, got {r.text[:BODY_CHARS]}")
    return data
