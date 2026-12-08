"""HTTP host for the agents: sign-in, the streaming chat endpoint and the MCP Lab."""

from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .agents.context import RunContext
from .agents.llm import close_chat_client
from .agents.orchestrator import run_turn
from .auth import User, current_user, router
from .config import settings
from .lab import router as lab_router
from .streaming import stream

@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        await close_chat_client()


app = FastAPI(title="Fabric IQ demo", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.include_router(router)
app.include_router(lab_router)

CurrentUser = Annotated[User, Depends(current_user)]


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=8000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)


@app.get("/readiness")
def readiness():
    return {"status": "ready"}


@app.get("/api/me")
def me(user: CurrentUser):
    return {"name": user.name, "email": user.email}


@app.post("/api/chat")
async def chat(request: ChatRequest, user: CurrentUser):
    async def work(run: RunContext) -> None:
        await run_turn([(m.role, m.text) for m in request.messages], run)

    return stream("POST /api/chat", user, work)
