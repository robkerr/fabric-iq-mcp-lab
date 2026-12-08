"""Runs a piece of work as the signed-in user, and streams its trace to the browser."""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable

from fastapi.responses import StreamingResponse

from .agents.context import RunContext
from .agents.mcp import root_cause
from .auth import User
from .config import settings
from .tracing import Tracer

log = logging.getLogger("uvicorn.error")

Work = Callable[[RunContext], Awaitable[None]]


async def _handle(name: str, user: User, work: Work, tracer: Tracer) -> None:
    try:
        async with tracer.span("api", name, signed_in_as=user.email):
            async with tracer.span("auth", "Get user's Fabric token", scope=settings.fabric_scope) as (_, shown):
                token = await user.fabric_token()
                shown["token"] = f"delegated, on behalf of {user.email}"
            await work(RunContext(tracer, user.email, {"fabric": token}))
    except Exception as exc:
        log.exception("%s failed", name)
        tracer.emit("error", message=root_cause(exc))
    finally:
        tracer.emit("done")
        tracer.queue.put_nowait(None)


def stream(name: str, user: User, work: Work) -> StreamingResponse:
    tracer = Tracer()

    async def events():
        task = asyncio.create_task(_handle(name, user, work, tracer))
        try:
            while (event := await tracer.queue.get()) is not None:
                yield f"data: {json.dumps(event, default=str)}\n\n"
        finally:
            task.cancel()  # the browser went away: stop the work too

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )
