"""POST JSON to a hosted API with retries: a structured warning per failed attempt, then the last error."""
from __future__ import annotations

import logging
import time

import httpx

log = logging.getLogger("docproc.http")

# Hosted APIs return these for transient overload; other 4xx (bad key, bad request) will not heal on retry.
RETRYABLE_STATUS = frozenset({408, 409, 425, 429, 500, 502, 503, 504})
BODY_CHARS = 500


class ApiCallError(RuntimeError):
    """A hosted API call failed after its retries. The message names the call, status and response body."""


def post_json(client: httpx.Client, url: str, body: dict, headers: dict[str, str], max_retries: int,
              backoff_s: float, what: str) -> dict:
    """Returns the decoded JSON response. `what` names the call in errors, e.g. "embeddings model=m batch=4".

    Waits `backoff_s * 2**(attempt-1)` seconds (capped at 30) between attempts, so rate limits can clear.

    The request body is never put in the error: it can hold document text or images. Headers (API keys) neither.
    """
    last = ""
    attempts = 0
    for attempt in range(1, max_retries + 2):
        attempts = attempt
        try:
            r = client.post(url, json=body, headers=headers)
        except httpx.HTTPError as e:
            last = f"{type(e).__name__}: {e}"
        else:
            if r.status_code < 400:
                try:
                    return r.json()
                except ValueError as e:
                    last = f"status {r.status_code}, response is not JSON ({e}): {r.text[:BODY_CHARS]}"
            else:
                last = f"status {r.status_code}: {r.text[:BODY_CHARS]}"
                if r.status_code not in RETRYABLE_STATUS:
                    break
        if attempt <= max_retries:
            log.warning("hosted API call failed, retrying", extra={"call": what, "url": url, "attempt": attempt, "error": last})
            time.sleep(min(backoff_s * 2 ** (attempt - 1), 30.0))
    raise ApiCallError(f"{what} failed at {url} after {attempts} attempt(s): {last}")
