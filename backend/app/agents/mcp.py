"""Connects agents to remote MCP servers over Streamable HTTP, as the signed-in user."""

import json
import zlib
from contextlib import asynccontextmanager, contextmanager

import httpx2
from agent_framework import MCPStreamableHTTPTool
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from ..tracing import Span, Tracer

TIMEOUT_SECONDS = 120
MAX_MESSAGE_BYTES = 16 * 1024 * 1024


def readable_body(raw: bytes, encoding: str, content_type: str) -> str:
    """Decode a captured response. SSE is reduced to the JSON-RPC messages it carries."""
    if encoding in ("gzip", "deflate"):
        try:
            raw = zlib.decompressobj(47 if encoding == "gzip" else 15).decompress(raw)
        except zlib.error:
            return f"({len(raw):,} bytes that could not be decompressed)"
    elif encoding not in ("", "identity"):
        return f"({len(raw):,} bytes, {encoding}-encoded)"
    text = raw.decode("utf-8", "replace")
    if content_type.startswith("text/event-stream"):
        text = "\n".join(line[5:].strip() for line in text.splitlines() if line.startswith("data:"))
    try:
        return json.dumps(json.loads(text), indent=2, ensure_ascii=False)
    except ValueError:
        return text


class CapturedStream(httpx2.AsyncByteStream):
    """Copies a response body into its span as the MCP client reads it, without buffering the stream."""

    def __init__(self, response: httpx2.Response, span: Span):
        self._inner, self._response, self._span = response.stream, response, span
        self._chunks: list[bytes] = []
        self._ended = False

    async def __aiter__(self):
        async for chunk in self._inner:
            self._chunks.append(chunk)
            yield chunk

    async def aclose(self) -> None:
        if not self._ended:
            self._ended = True
            status, headers = self._response.status_code, self._response.headers
            self._span.end(
                error=f"HTTP {status}" if status >= 400 else None,
                http_status=status,
                response_headers={k: v for k, v in headers.items() if k.lower() != "set-cookie"},
                response_body=readable_body(
                    b"".join(self._chunks), headers.get("content-encoding", ""), headers.get("content-type", "")
                )
                or None,
            )
        await self._inner.aclose()


class WireTap:
    """Shows the actual HTTP requests that carry the MCP protocol, without the token."""

    def __init__(self, tracer: Tracer, user: str, capture_responses: bool = False):
        self.tracer, self.user, self.capture_responses = tracer, user, capture_responses
        self.default_parent: str | None = None
        self._open: list[tuple[str, str]] = []

    @contextmanager
    def attribute_to(self, tool: str, span_id: str):
        # The MCP transport sends from its own task, so nesting has to be matched by tool name.
        entry = (tool, span_id)
        self._open.append(entry)
        try:
            yield
        finally:
            self._open.remove(entry)

    async def on_request(self, request: httpx2.Request) -> None:
        if request.method != "POST":
            return
        try:
            message = json.loads(request.content)
        except ValueError:
            return
        method = message.get("method", "response")
        tool = (message.get("params") or {}).get("name")
        parent = next((s for t, s in reversed(self._open) if t == tool), self.default_parent)
        headers = {k: v for k, v in request.headers.items() if k.lower() not in ("authorization", "cookie")}
        request.extensions["span"] = self.tracer.start(
            "http",
            method,
            parent=parent,
            request=f"POST {request.url}",
            authorization=f"Bearer •••••• (delegated token for {self.user})",
            request_headers=headers if self.capture_responses else None,
            body=message,
        )

    async def on_response(self, response: httpx2.Response) -> None:
        if span := response.request.extensions.get("span"):
            if self.capture_responses:
                response.stream = CapturedStream(response, span)
                return
            error = f"HTTP {response.status_code}" if response.status_code >= 400 else None
            span.end(error=error, http_status=response.status_code)


@asynccontextmanager
async def connect(tracer: Tracer, name: str, url: str, token: str, user: str, allowed_tools: list[str]):
    """A fresh connection per request, so one user's identity can never leak into another's."""
    wire = WireTap(tracer, user)
    async with httpx2.AsyncClient(
        timeout=TIMEOUT_SECONDS,
        event_hooks={"request": [wire.on_request], "response": [wire.on_response]},
    ) as http:
        tool = MCPStreamableHTTPTool(
            name=name,
            url=url,
            http_client=http,
            static_headers={"Authorization": f"Bearer {token}"},
            allowed_tools=allowed_tools,
            load_prompts=False,
            request_timeout=TIMEOUT_SECONDS,
        )
        try:
            async with tracer.span("mcp", f"Connect to {name}", server=url, runs_as=user) as (span, shown):
                wire.default_parent = span.id
                await tool.connect()
                shown["tools"] = [f.name for f in tool.functions]
            yield tool, wire
        finally:
            await tool.close()


@asynccontextmanager
async def connect_raw(tracer: Tracer, name: str, url: str, token: str, user: str):
    """A plain MCP session with no agent in between, for the MCP Lab. Traces full responses."""
    wire = WireTap(tracer, user, capture_responses=True)
    async with httpx2.AsyncClient(
        timeout=TIMEOUT_SECONDS,
        headers={"Authorization": f"Bearer {token}", "Accept-Encoding": "identity"},
        event_hooks={"request": [wire.on_request], "response": [wire.on_response]},
    ) as http:
        # Set before the transport starts, so even the first request is nested.
        connecting = tracer.start("mcp", f"Connect to {name}", server=url, runs_as=user)
        wire.default_parent = connecting.id
        connected = False
        try:
            async with (
                streamable_http_client(url, http_client=http, max_sse_event_size=MAX_MESSAGE_BYTES) as streams,
                ClientSession(streams[0], streams[1], read_timeout_seconds=TIMEOUT_SECONDS) as session,
            ):
                hello = await session.initialize()
                connected = True
                connecting.end(
                    protocol=hello.protocol_version,
                    server_info=hello.server_info.model_dump(mode="json", exclude_none=True),
                    capabilities=hello.capabilities.model_dump(mode="json", exclude_none=True),
                    instructions=hello.instructions,
                )
                yield session, wire
        except BaseException as exc:
            if not connected:
                connecting.end(error=root_cause(exc))
            raise


def root_cause(exc: BaseException) -> str:
    """The transport runs in task groups, which wrap the real error in exception groups."""
    while isinstance(exc, BaseExceptionGroup):
        exc = exc.exceptions[0]
    return str(exc) or type(exc).__name__
