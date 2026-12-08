import asyncio
from collections.abc import Awaitable, Callable

from agent_framework.openai import OpenAIChatCompletionClient
from azure.identity import DefaultAzureCredential, get_bearer_token_provider
from openai import AsyncOpenAI

from ..config import settings

_client: AsyncOpenAI | None = None
_credential: DefaultAzureCredential | None = None


def chat_client() -> OpenAIChatCompletionClient:
    """Works with llama.cpp, LM Studio, and the Azure OpenAI / Foundry v1 endpoint."""
    global _client, _credential
    if _client is None:
        api_key: str | Callable[[], Awaitable[str]] = settings.llm_api_key or "not-needed"
        if settings.llm_uses_entra:
            _credential = DefaultAzureCredential()
            token_provider = get_bearer_token_provider(
                _credential, "https://cognitiveservices.azure.com/.default"
            )

            async def bearer_token() -> str:
                # CLI sign-in and managed identity token acquisition must not block streaming.
                return await asyncio.to_thread(token_provider)

            api_key = bearer_token
        _client = AsyncOpenAI(base_url=settings.llm_base_url, api_key=api_key)
    return OpenAIChatCompletionClient(model=settings.llm_model, async_client=_client)


async def close_chat_client() -> None:
    global _client, _credential
    client, _client = _client, None
    credential, _credential = _credential, None
    try:
        if client is not None:
            await client.close()
    finally:
        if credential is not None:
            credential.close()


def chat_options() -> dict:
    """Blank settings are left out, because some cloud models reject these parameters."""
    options = {}
    if settings.llm_reasoning_effort:
        options["reasoning_effort"] = settings.llm_reasoning_effort
    if settings.llm_temperature is not None:
        options["temperature"] = settings.llm_temperature
    return options
