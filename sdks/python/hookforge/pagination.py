"""Auto-paginating iterators over the ``limit``/``offset`` list routes (Decision #12).

Callers iterate every row without managing offsets; the walk stops on the first short
page. Offset paging on an actively-growing dataset can skip or repeat rows as earlier
pages shift — bound long scans with ``since``/``until`` for stable results
(faza5 § In-depth H).
"""

from __future__ import annotations

from typing import AsyncIterator, Awaitable, Callable, Iterator, List, TypeVar

T = TypeVar("T")


def paginate(
    fetch_page: Callable[[int, int], List[T]],
    *,
    limit: int,
    start_offset: int = 0,
) -> Iterator[T]:
    """Yield items across pages until a page shorter than ``limit`` is returned."""
    offset = start_offset
    while True:
        page = fetch_page(limit, offset)
        for item in page:
            yield item
        if len(page) < limit:
            return
        offset += len(page)


async def apaginate(
    fetch_page: Callable[[int, int], Awaitable[List[T]]],
    *,
    limit: int,
    start_offset: int = 0,
) -> AsyncIterator[T]:
    """Async counterpart of :func:`paginate`."""
    offset = start_offset
    while True:
        page = await fetch_page(limit, offset)
        for item in page:
            yield item
        if len(page) < limit:
            return
        offset += len(page)
