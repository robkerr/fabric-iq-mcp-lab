"""Nested spans, streamed to the UI while the work is still happening.

The current span lives in a ContextVar, so anything awaited inside a span
(including parallel tool calls) is nested under it automatically.
"""

import asyncio
import time
import uuid
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Any

_current: ContextVar[str | None] = ContextVar("current_span", default=None)
MAX_TEXT = 12_000


def clip(value: Any) -> Any:
    """Keep trace payloads small enough to render."""
    if isinstance(value, str) and len(value) > MAX_TEXT:
        return f"{value[:MAX_TEXT]}\n… {len(value) - MAX_TEXT:,} more characters"
    return value


class Span:
    def __init__(self, tracer: "Tracer", kind: str, name: str, parent: str | None, attrs: dict):
        self.tracer, self.id = tracer, uuid.uuid4().hex[:12]
        self.started = time.perf_counter()
        tracer.emit("span.start", id=self.id, parent=parent, kind=kind, name=name, attrs=self._clean(attrs))

    @staticmethod
    def _clean(attrs: dict) -> dict:
        return {k: clip(v) for k, v in attrs.items() if v is not None}

    def end(self, error: str | None = None, **attrs: Any) -> None:
        if error:
            attrs["error"] = error
        self.tracer.emit(
            "span.end",
            id=self.id,
            status="error" if error else "ok",
            ms=round((time.perf_counter() - self.started) * 1000),
            attrs=self._clean(attrs),
        )


class Tracer:
    """One per request. Events go to a queue that the SSE response drains."""

    def __init__(self) -> None:
        self.queue: asyncio.Queue[dict | None] = asyncio.Queue()
        self._t0 = time.perf_counter()

    def emit(self, type: str, **payload: Any) -> None:
        at = round((time.perf_counter() - self._t0) * 1000)
        self.queue.put_nowait({"type": type, "at": at, **payload})

    def start(self, kind: str, name: str, parent: str | None = None, **attrs: Any) -> Span:
        return Span(self, kind, name, parent or _current.get(), attrs)

    @asynccontextmanager
    async def span(self, kind: str, name: str, **attrs: Any):
        """Yields (span, result). Whatever is put in `result` is shown when the span ends."""
        span, result = self.start(kind, name, **attrs), {}
        token = _current.set(span.id)
        try:
            yield span, result
        except BaseException as exc:
            span.end(error=str(exc) or type(exc).__name__, **result)
            raise
        else:
            span.end(**result)
        finally:
            _current.reset(token)
