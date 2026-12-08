"""Agent Framework middleware that turns LLM and MCP tool calls into trace spans."""

import json
from typing import Any

from agent_framework import ChatContext, ChatMiddleware, FunctionInvocationContext, FunctionMiddleware

from ..config import settings
from ..tracing import Tracer
from .mcp import WireTap


def text_of(result: Any) -> str:
    """Tool results arrive as a string, a Content, or a list of Contents."""
    if result is None:
        return ""
    if isinstance(result, str):
        return result
    if isinstance(result, (list, tuple)):
        return "\n".join(text_of(item) for item in result)
    text = getattr(result, "text", None)
    return text if isinstance(text, str) else str(result)


def query_tables(value: Any) -> list[dict]:
    """Find ExecuteQuery's result tables, however the server wrapped them.

    Fabric returns one JSON document per query, and MCP may nest those as strings.
    """
    if isinstance(value, dict):
        if isinstance(result := value.get("executionResult"), dict):
            return [
                {"columns": [c["name"] for c in table["columns"]], "rows": table["rows"]}
                for table in result.get("tables", [])
                if table.get("rows")
            ]
        return [t for item in value.values() for t in query_tables(item)]
    if isinstance(value, list):
        return [t for item in value for t in query_tables(item)]
    if not isinstance(value, str):
        return []
    decoder, tables, pos = json.JSONDecoder(), [], 0
    while (pos := value.find("{", pos)) != -1:
        try:
            document, pos = decoder.raw_decode(value, pos)
        except json.JSONDecodeError:
            pos += 1
        else:
            tables += query_tables(document)
    return tables


class TraceLLM(ChatMiddleware):
    def __init__(self, tracer: Tracer):
        self.tracer = tracer

    async def process(self, context: ChatContext, call_next) -> None:
        last = context.messages[-1] if context.messages else None
        span = self.tracer.start(
            "llm",
            settings.llm_model,
            endpoint=f"{settings.llm_base_url}/chat/completions",
            messages=len(context.messages),
            input=last.text if last and last.text else None,
        )

        def finish(response):
            calls = [c for m in response.messages for c in m.contents if c.type == "function_call"]
            usage = response.usage_details or {}
            span.end(
                decision="call " + ", ".join(c.name for c in calls) if calls else "answer",
                tokens_in=usage.get("input_token_count"),
                tokens_out=usage.get("output_token_count"),
                output=response.text or None,
            )
            return response

        if context.stream:
            context.stream_result_hooks.append(finish)
        try:
            await call_next()
        except Exception as exc:
            span.end(error=str(exc))
            raise
        if not context.stream:
            finish(context.result)


class TraceMCP(FunctionMiddleware):
    """Wraps every MCP tool call, and captures the rows that queries return."""

    def __init__(self, tracer: Tracer, server: str, wire: WireTap, tables: list[dict]):
        self.tracer, self.server, self.wire, self.tables = tracer, server, wire, tables

    async def process(self, context: FunctionInvocationContext, call_next) -> None:
        args = context.arguments
        args = args.model_dump(exclude_none=True) if hasattr(args, "model_dump") else dict(args)
        name = context.function.name
        dax = "\n\n".join(args.get("daxQueries") or []) if name == "ExecuteQuery" else None
        async with self.tracer.span("mcp", name, server=self.server, arguments=args, dax=dax) as (span, shown):
            with self.wire.attribute_to(name, span.id):
                await call_next()
            text = text_of(context.result)
            shown["result"] = text
            if name == "ExecuteQuery" and (tables := query_tables(text)):
                self.tables[:] = tables  # the latest successful query wins
                shown["rows"] = sum(len(t["rows"]) for t in tables)
