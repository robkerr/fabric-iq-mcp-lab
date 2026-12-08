from dataclasses import dataclass, field

from ..tracing import Tracer


@dataclass
class RunContext:
    """Everything a run needs from its host. Nothing here depends on FastAPI."""

    tracer: Tracer
    user_email: str
    # Delegated access tokens by lane, e.g. {"fabric": "..."}. Never shown to the LLM or traced.
    tokens: dict[str, str] = field(repr=False)
