"""Bounded, order-preserving parallel map for I/O-bound adapter calls (hosted LLM, OCR)."""
from __future__ import annotations

from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import TypeVar

T = TypeVar("T")
R = TypeVar("R")


def map_ordered(fn: Callable[[T], R], items: Sequence[T], limit: int) -> list[R]:
    """Applies `fn` to every item with at most `limit` calls in flight; results keep input order.

    `limit == 1` runs in the calling thread, exactly like a plain loop (local GPU models need this:
    one page or section at a time keeps memory flat). The first exception, in input order, is raised.
    """
    if limit < 1:
        raise ValueError(f"concurrency limit must be >= 1, got {limit}")
    if limit == 1 or len(items) <= 1:
        return [fn(item) for item in items]
    with ThreadPoolExecutor(max_workers=min(limit, len(items))) as pool:
        return list(pool.map(fn, items))
