"""Specialist agents. Each one owns a single MCP server (a "lane").

To add Work IQ, Foundry IQ, GitHub…: append a Specialist to `specialists()` and
supply its token in RunContext.tokens. The orchestrator picks it up as a new tool.
"""

import json
from dataclasses import dataclass

from agent_framework import Agent, AgentResponse, FunctionTool

from ..config import settings
from .context import RunContext
from .llm import chat_client, chat_options
from .mcp import connect
from .middleware import TraceLLM, TraceMCP


@dataclass(frozen=True)
class Specialist:
    key: str  # looks up the token in RunContext.tokens
    name: str
    tool_name: str
    description: str  # how the orchestrator decides when to delegate
    server_name: str
    url: str
    allowed_tools: list[str]
    instructions: str


def specialists() -> list[Specialist]:
    return [
        Specialist(
            key="fabric",
            name="Sales Analysis Agent",
            tool_name="ask_sales_analysis_agent",
            description=(
                "Answers questions about sales, revenue, gross margin, profit, cost and units by date, "
                "region, customer, product or channel, using the company's governed semantic model."
            ),
            server_name="Fabric IQ",
            url=settings.fabric_mcp_url,
            allowed_tools=[
                "DiscoverArtifacts",
                "ResolveFabricItem",
                "GetSemanticModelSchema",
                "GetReportMetadata",
                "ValueSearch",
                "ExecuteQuery",
            ],
            instructions=f"""You answer data questions with the Fabric IQ tools. Today is {settings.today:%Y-%m-%d}.

Work in this order, one tool call at a time:
1. DiscoverArtifacts: find the semantic model "{settings.fabric_semantic_model}" in workspace "{settings.fabric_workspace}" (artifactTypes ["SemanticModel"], maxResults 3). Copy its ArtifactId exactly.
2. GetSemanticModelSchema with that artifactId and no queries. Follow its CustomInstructions and measure descriptions.
3. ValueSearch, only if the question names a specific region, product, category, channel or customer. Filter on the exact value it returns, not the user's wording.
4. ExecuteQuery with one DAX query.

DAX rules:
- Always use the model's measures. Never recompute a metric from other values.
- Group-by columns come first, then filters, then "Label", [Measure] pairs. A label is only ever followed by a [Measure], never by a column:
  EVALUATE SUMMARIZECOLUMNS('Date'[Calendar Month], TREATAS({{2025}}, 'Date'[Calendar Year]), "Net Sales", [Net Sales])
- Put text values in double quotes: TREATAS({{"West"}}, 'Region'[Sales Region]). Leave Integer values unquoted.
- Return only the columns the question needs.
- If a query fails, read the error, fix the query and retry, at most twice.

If ValueSearch finds no match, do not guess: say the name is not in the data.
Finish with one short sentence naming the measure and filters you used. The rows are passed on automatically, so never list them or draw a table. Never invent numbers.""",
        )
    ]


def model_agent(artifact_id: str, model_name: str) -> Specialist:
    """The MCP Lab's agent: the same Fabric IQ tools, for whichever semantic model was picked."""
    return Specialist(
        key="fabric",
        name="Semantic Model Agent",
        tool_name="ask_semantic_model",
        description="Answers questions from one semantic model.",
        server_name="Fabric IQ",
        url=settings.fabric_mcp_url,
        allowed_tools=["GetSemanticModelSchema", "ValueSearch", "ExecuteQuery"],
        instructions=f"""You answer data questions from one semantic model with the Fabric IQ tools. Today is {settings.today:%Y-%m-%d}.
The model is {json.dumps(model_name)}. Its artifactId is {artifact_id}. Copy it exactly.

Work in this order, one tool call at a time:
1. GetSemanticModelSchema with that artifactId and no queries. Follow its CustomInstructions and descriptions.
2. ValueSearch, only if the question names a specific value to filter on. Filter on the exact value it returns.
3. ExecuteQuery with one DAX query.

DAX rules:
- Use only tables, columns and measures from the schema. Prefer the model's measures. If it has none that fit, aggregate columns, e.g. SUM('Table'[Column]).
- Group-by columns come first, then filters, then "Label", expression pairs:
  EVALUATE SUMMARIZECOLUMNS('Table'[Group Column], TREATAS({{"Value"}}, 'Table'[Filter Column]), "Label", [Measure])
- Put text values in double quotes. Leave Integer values unquoted.
- If a query fails, read the error, fix the query and retry, at most twice.

If ValueSearch finds no match, do not guess: say that ValueSearch did not find the name.
Finish with one or two short sentences: the takeaway, and the measure and filters you used. The user already sees the rows, so do not list them. Never invent numbers.""",
    )


async def investigate(spec: Specialist, run: RunContext, task: str) -> tuple[AgentResponse, list[dict]]:
    """Runs one specialist. Returns its response and the exact rows, which also go to the UI."""
    async with run.tracer.span("agent", spec.name, task=task) as (_, shown):
        tables: list[dict] = []
        async with connect(
            run.tracer, spec.server_name, spec.url, run.tokens[spec.key], run.user_email, spec.allowed_tools
        ) as (mcp_tool, wire):
            agent = Agent(
                chat_client(),
                spec.instructions,
                name=spec.name,
                tools=[mcp_tool],
                default_options=chat_options(),
                middleware=[TraceLLM(run.tracer), TraceMCP(run.tracer, spec.server_name, wire, tables)],
            )
            response = await agent.run(task)
        shown["findings"] = response.text
        if tables:
            run.tracer.emit("data", source=spec.server_name, tables=tables)
        return response, tables


def as_tool(spec: Specialist, run: RunContext) -> FunctionTool:
    async def delegate(task: str) -> str:
        response, tables = await investigate(spec, run, task)
        if not tables:
            return response.text
        # The orchestrator gets the exact rows too, not the LLM's retyping of them.
        return f"{response.text}\n\nExact query results:\n{json.dumps(tables)}"

    return FunctionTool(
        name=spec.tool_name,
        description=spec.description,
        func=delegate,
        input_model={
            "type": "object",
            "properties": {
                "task": {"type": "string", "description": "A complete, self-contained question."}
            },
            "required": ["task"],
        },
    )
