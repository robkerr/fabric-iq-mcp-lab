from datetime import date
from urllib.parse import urlsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    llm_base_url: str = "http://host.docker.internal:1234/v1"
    llm_model: str = "qwen/qwen3.8-27b"
    llm_api_key: str = ""
    llm_reasoning_effort: str = "none"
    llm_temperature: float | None = 0

    entra_tenant_id: str = ""
    entra_client_id: str = ""
    auth_redirect_uri: str = "http://localhost:8000/auth/callback"
    frontend_url: str = "http://localhost:3000"

    fabric_mcp_url: str = "https://api.fabric.microsoft.com/v1/mcp/fabricaihub/integrations/m365"
    fabric_scope: str = "https://api.fabric.microsoft.com/.default"
    fabric_semantic_model: str = "Retail Sales"
    fabric_workspace: str = "fabric-iq-youtube"

    demo_date: date | None = None

    @field_validator("demo_date", "llm_temperature", mode="before")
    @classmethod
    def _blank_is_none(cls, value):
        return None if value == "" else value

    @property
    def llm_uses_entra(self) -> bool:
        endpoint = urlsplit(self.llm_base_url)
        return (
            not self.llm_api_key
            and endpoint.scheme == "https"
            and endpoint.hostname is not None
            and endpoint.hostname.endswith((".openai.azure.com", ".services.ai.azure.com"))
            and endpoint.port in (None, 443)
            and endpoint.username is None
            and endpoint.password is None
            and endpoint.path.rstrip("/") == "/openai/v1"
            and not endpoint.query
            and not endpoint.fragment
        )

    @property
    def today(self) -> date:
        return self.demo_date or date.today()


settings = Settings()
