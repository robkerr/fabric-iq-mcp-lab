from agent_framework.openai import OpenAIChatCompletionClient

from ..config import settings


def chat_client() -> OpenAIChatCompletionClient:
    """Works with llama.cpp, LM Studio, and the Azure OpenAI / Foundry v1 endpoint."""
    return OpenAIChatCompletionClient(
        model=settings.llm_model,
        base_url=settings.llm_base_url,
        api_key=settings.llm_api_key or "not-needed",  # the SDK insists on a value
    )


def chat_options() -> dict:
    """Blank settings are left out, because some cloud models reject these parameters."""
    options = {}
    if settings.llm_reasoning_effort:
        options["reasoning_effort"] = settings.llm_reasoning_effort
    if settings.llm_temperature is not None:
        options["temperature"] = settings.llm_temperature
    return options
