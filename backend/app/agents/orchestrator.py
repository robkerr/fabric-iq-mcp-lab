"""The top-level agent: understands the request, delegates to specialists, writes the answer."""

from collections.abc import Sequence

from agent_framework import Agent

from ..config import settings
from .context import RunContext
from .llm import chat_client, chat_options
from .middleware import TraceLLM
from .specialists import as_tool, specialists


def build_orchestrator(run: RunContext) -> Agent:
    """Returns a standard Agent Framework agent, which is also what a Foundry hosted agent serves."""
    return Agent(
        chat_client(),
        f"""You are the sales assistant inside Northwind Outfitters' Sales Desk app. Today is {settings.today:%Y-%m-%d}.

- You cannot see the business data and do not know which names exist in it. Only the specialist tools do. Call one for EVERY data question, including short follow-ups such as "and for the west coast?". Never answer from memory or earlier turns, and never say something is missing unless a specialist told you so in this turn.
- Pass on one complete question, filling in what a follow-up leaves out from the conversation. Keep the user's own names for places, products and customers, and do not ask for anything extra.
- The app already shows the user a chart and table of the exact results. Reply with one to three short sentences giving the main takeaway. Do not repeat every row or draw a table.
- Quote figures exactly as returned. Do not calculate new ones or speculate about causes.
- If a specialist fails or finds nothing, say so plainly.""",
        name="Orchestrator",
        tools=[as_tool(spec, run) for spec in specialists()],
        default_options=chat_options(),
        middleware=[TraceLLM(run.tracer)],
    )


def as_prompt(messages: Sequence[tuple[str, str]]) -> str:
    """Fold the history into one message.

    Earlier turns are kept as text only, without their tool calls. Replayed as chat
    messages they teach smaller models to answer follow-ups without calling a tool.
    """
    *history, (_, question) = messages
    if not history:
        return question
    transcript = "\n".join(f"{role}: {text}" for role, text in history)
    return f"<conversation_so_far>\n{transcript}\n</conversation_so_far>\n\nNew message: {question}"


async def run_turn(messages: Sequence[tuple[str, str]], run: RunContext) -> None:
    """Runs one conversation turn. The answer and the trace are both emitted on run.tracer."""
    question = messages[-1][1]
    async with run.tracer.span("agent", "Orchestrator", question=question) as (_, shown):
        agent = build_orchestrator(run)
        stream = agent.run(as_prompt(messages), stream=True)
        answer = ""
        async for update in stream:
            if update.text:
                answer += update.text
                run.tracer.emit("text", delta=update.text)
        await stream.get_final_response()
        shown["answer"] = answer
