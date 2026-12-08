"""MCP Lab: browse Fabric, and call each Fabric IQ MCP tool directly with no LLM involved.

Every endpoint streams the same trace events as the chat, plus one "result" event.
"""

import json
from typing import Annotated, Any
from uuid import UUID

import httpx2
from fastapi import APIRouter, Depends
from mcp import types
from pydantic import BaseModel, Field

from .agents.context import RunContext
from .agents.mcp import connect_raw
from .agents.middleware import query_tables
from .agents.specialists import investigate, model_agent
from .auth import User, current_user
from .config import settings
from .streaming import stream

FABRIC_API = "https://api.fabric.microsoft.com/v1"
MAX_PAGES = 20

router = APIRouter(prefix="/api/lab")
CurrentUser = Annotated[User, Depends(current_user)]


class ToolCall(BaseModel):
    tool: str = Field(min_length=1, max_length=200)
    arguments: dict[str, Any]


class Question(BaseModel):
    artifact_id: UUID
    model_name: str = Field(max_length=300)
    question: str = Field(min_length=1, max_length=8000)


class AccessDenied(Exception):
    """Fabric's REST API refused the token, usually because the app lacks Workspace.Read.All."""


async def fabric_list(run: RunContext, path: str) -> list[dict]:
    """GET every page of a Fabric REST list. The MCP server has no tool that lists workspaces."""
    items: list[dict] = []
    params: dict[str, str] = {}
    async with httpx2.AsyncClient(timeout=60) as http:
        for _ in range(MAX_PAGES):
            async with run.tracer.span(
                "rest",
                f"GET {path}",
                request=f"GET {FABRIC_API}{path}",
                authorization=f"Bearer •••••• (delegated token for {run.user_email})",
            ) as (_span, shown):
                response = await http.get(
                    FABRIC_API + path, params=params, headers={"Authorization": f"Bearer {run.tokens['fabric']}"}
                )
                shown["http_status"] = response.status_code
                shown["response_body"] = response.text
                if response.status_code in (401, 403):
                    raise AccessDenied(f"HTTP {response.status_code}")
                if response.status_code >= 400:
                    raise RuntimeError(f"Fabric REST API returned HTTP {response.status_code}")
                page = response.json()
            items += page.get("value", [])
            if not (token := page.get("continuationToken")):
                break
            params = {"continuationToken": token}
    return items


async def call_tool(run: RunContext, name: str, arguments: dict) -> dict:
    async with connect_raw(
        run.tracer, "Fabric IQ", settings.fabric_mcp_url, run.tokens["fabric"], run.user_email
    ) as (session, wire):
        queries = arguments.get("daxQueries") if name == "ExecuteQuery" else None
        dax = "\n\n".join(map(str, queries)) if isinstance(queries, list) else None
        async with run.tracer.span("mcp", name, server="Fabric IQ", arguments=arguments, dax=dax) as (span, shown):
            with wire.attribute_to(name, span.id):
                # Not session.call_tool(): that rejects results that don't match the declared
                # schema, and a diagnostic tool should show whatever came back.
                result = await session.send_request(
                    types.CallToolRequest(params=types.CallToolRequestParams(name=name, arguments=arguments)),
                    types.CallToolResult,
                )
            text = "\n".join(
                c.text if isinstance(c, types.TextContent) else c.model_dump_json(by_alias=True, exclude_none=True)
                for c in result.content
            )
            if not text and result.structured_content is not None:
                text = json.dumps(result.structured_content)
            tables = query_tables(text) if name == "ExecuteQuery" else []
            shown["tool_error"] = True if result.is_error else None
            shown["result"] = text
            if tables:
                shown["rows"] = sum(len(t["rows"]) for t in tables)
    return {"isError": bool(result.is_error), "text": text, "tables": tables}


async def discover_workspaces(run: RunContext) -> tuple[list[dict], list[dict]]:
    """Without REST access, work out the workspaces from what DiscoverArtifacts can see (50 items at most)."""
    found = await call_tool(
        run,
        "DiscoverArtifacts",
        {"searchQuery": "*", "artifactTypes": ["SemanticModel", "Report"], "maxResults": 50},
    )
    if found["isError"]:
        raise RuntimeError(found["text"] or "DiscoverArtifacts failed")
    items = [
        {
            "id": a["ArtifactId"],
            "name": a["Name"],
            "type": a["ArtifactType"].replace(" ", ""),
            "workspace": a.get("WorkspaceName") or "(unknown workspace)",
        }
        for a in json.loads(found["text"]).get("artifacts", [])
    ]
    names = sorted({i["workspace"] for i in items}, key=str.lower)
    return [{"id": name, "name": name} for name in names], items


@router.post("/workspaces")
async def workspaces(user: CurrentUser):
    async def work(run: RunContext) -> None:
        items = None
        try:
            found = [{"id": w["id"], "name": w["displayName"]} for w in await fabric_list(run, "/workspaces")]
            found.sort(key=lambda w: w["name"].lower())
        except AccessDenied:
            found, items = await discover_workspaces(run)
        # `items` is only set by the fallback, which finds the models and reports at the same time.
        run.tracer.emit(
            "result",
            value={
                "workspaces": found,
                "items": items,
                "defaultWorkspace": settings.fabric_workspace,
                "defaultModel": settings.fabric_semantic_model,
            },
        )

    return stream("POST /api/lab/workspaces", user, work)


@router.post("/workspaces/{workspace_id}/items")
async def workspace_items(workspace_id: UUID, user: CurrentUser):
    async def work(run: RunContext) -> None:
        items = [
            {"id": i["id"], "name": i["displayName"], "type": kind, "workspace": str(workspace_id)}
            for kind, path in (("SemanticModel", "semanticModels"), ("Report", "reports"))
            for i in await fabric_list(run, f"/workspaces/{workspace_id}/{path}")
        ]
        run.tracer.emit("result", value=items)

    return stream("POST /api/lab/workspaces/{id}/items", user, work)


@router.post("/tools")
async def tools(user: CurrentUser):
    async def work(run: RunContext) -> None:
        async with connect_raw(
            run.tracer, "Fabric IQ", settings.fabric_mcp_url, run.tokens["fabric"], run.user_email
        ) as (session, wire):
            async with run.tracer.span("mcp", "List tools", server="Fabric IQ") as (span, shown):
                wire.default_parent = span.id
                listed = (await session.list_tools()).tools
                shown["tools"] = [t.name for t in listed]
        run.tracer.emit(
            "result",
            value=[{"name": t.name, "description": t.description or "", "inputSchema": t.input_schema} for t in listed],
        )

    return stream("POST /api/lab/tools", user, work)


@router.post("/call")
async def call(request: ToolCall, user: CurrentUser):
    async def work(run: RunContext) -> None:
        run.tracer.emit("result", value=await call_tool(run, request.tool, request.arguments))

    return stream("POST /api/lab/call", user, work)


@router.post("/ask")
async def ask(request: Question, user: CurrentUser):
    async def work(run: RunContext) -> None:
        response, _ = await investigate(
            model_agent(str(request.artifact_id), request.model_name), run, request.question
        )
        # Earlier messages are the LLM thinking aloud between tool calls. Some local models
        # also leave the end of their reasoning in the last one.
        answer = response.messages[-1].text if response.messages else ""
        run.tracer.emit("text", delta=(answer or response.text).rpartition("</think>")[2].strip())

    return stream("POST /api/lab/ask", user, work)
