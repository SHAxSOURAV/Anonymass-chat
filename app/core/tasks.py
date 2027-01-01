"""Background task helper retaining strong task references and logging errors."""

import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

logger = logging.getLogger(__name__)
_background_tasks: set[asyncio.Task[Any]] = set()


def fire_and_forget(coro: Coroutine[Any, Any, Any], *, label: str = "bg_task") -> None:
    task = asyncio.create_task(coro)
    _background_tasks.add(task)

    def _on_done(done_task: asyncio.Task[Any]) -> None:
        _background_tasks.discard(done_task)
        if done_task.cancelled():
            return
        exc = done_task.exception()
        if exc is not None:
            logger.error("background_task_failed label=%s error=%s", label, exc)

    task.add_done_callback(_on_done)
