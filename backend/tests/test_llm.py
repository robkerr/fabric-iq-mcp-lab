import asyncio
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx2
from azure.identity import CredentialUnavailableError
from openai import AsyncOpenAI, AuthenticationError

from app.agents import llm
from app.config import Settings


class LLMAuthTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.settings = Settings(
            llm_base_url="https://example.services.ai.azure.com/openai/v1",
            llm_model="gpt-4.1",
            llm_api_key="",
        )
        self.settings_patch = patch.object(llm, "settings", self.settings)
        self.settings_patch.start()
        self.addCleanup(self.settings_patch.stop)
        self.credential = Mock()
        self.credential_patch = patch.object(llm, "DefaultAzureCredential", return_value=self.credential)
        self.credential_factory = self.credential_patch.start()
        self.addCleanup(self.credential_patch.stop)
        self.requests = []
        self.status = 200

        def respond(request):
            self.requests.append(request)
            if self.status == 401:
                return httpx2.Response(401, json={"error": {"message": "Invalid key"}})
            return httpx2.Response(
                200,
                json={
                    "id": "test",
                    "object": "chat.completion",
                    "created": 0,
                    "model": "gpt-4.1",
                    "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK"}}],
                },
            )

        def create_client(**kwargs):
            return AsyncOpenAI(
                **kwargs,
                max_retries=0,
                http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(respond)),
            )

        self.client_patch = patch.object(llm, "AsyncOpenAI", side_effect=create_client)
        self.client_patch.start()
        self.addCleanup(self.client_patch.stop)

    async def asyncTearDown(self):
        await llm.close_chat_client()

    async def complete(self):
        await llm.chat_client().client.chat.completions.create(
            model=self.settings.llm_model, messages=[{"role": "user", "content": "Hello"}]
        )

    async def test_supplied_key_takes_precedence_even_on_azure(self):
        self.settings.llm_api_key = "explicit-key"
        await self.complete()
        self.assertEqual(self.requests[0].headers["Authorization"], "Bearer explicit-key")
        self.credential_factory.assert_not_called()

    async def test_local_endpoint_still_works_without_a_key(self):
        self.settings.llm_base_url = "http://host.docker.internal:1234/v1"
        await self.complete()
        self.assertEqual(self.requests[0].headers["Authorization"], "Bearer not-needed")
        self.credential_factory.assert_not_called()

    async def test_entra_provider_is_reused_and_evaluated_for_each_request_off_loop(self):
        def token():
            with self.assertRaises(RuntimeError):
                asyncio.get_running_loop()
            return next(tokens)

        tokens = iter(["first-token", "refreshed-token"])
        with patch.object(llm, "get_bearer_token_provider", return_value=token) as provider:
            first = llm.chat_client()
            await self.complete()
            await self.complete()
            self.assertIs(first.client, llm.chat_client().client)
        provider.assert_called_once_with(
            self.credential, "https://cognitiveservices.azure.com/.default"
        )
        self.assertEqual(
            [request.headers["Authorization"] for request in self.requests],
            ["Bearer first-token", "Bearer refreshed-token"],
        )
        await llm.close_chat_client()
        self.assertTrue(first.client.is_closed())
        self.credential.close.assert_called_once()

    async def test_missing_credentials_surface_without_sending_a_dummy_key(self):
        with patch.object(
            llm,
            "get_bearer_token_provider",
            return_value=Mock(side_effect=CredentialUnavailableError("Sign in with Azure CLI")),
        ):
            with self.assertRaisesRegex(CredentialUnavailableError, "Sign in with Azure CLI"):
                await self.complete()
        self.assertEqual(self.requests, [])

    async def test_rejected_key_does_not_fall_back_to_entra(self):
        self.settings.llm_api_key = "invalid-key"
        self.status = 401
        with self.assertRaises(AuthenticationError):
            await self.complete()
        self.assertEqual(len(self.requests), 1)
        self.credential_factory.assert_not_called()

    async def test_cleanup_closes_credentials_even_if_client_close_fails(self):
        with patch.object(llm, "get_bearer_token_provider", return_value=Mock()):
            client = llm.chat_client().client
        await client.close()
        with patch.object(client, "close", new=AsyncMock(side_effect=RuntimeError("close failed"))):
            with self.assertRaisesRegex(RuntimeError, "close failed"):
                await llm.close_chat_client()
        self.credential.close.assert_called_once()
        self.assertIsNone(llm._client)
        self.assertIsNone(llm._credential)

    def test_only_trusted_azure_v1_endpoints_receive_entra_tokens(self):
        for endpoint in (
            "https://example.services.ai.azure.com/openai/v1",
            "https://example.openai.azure.com/openai/v1/",
            "https://EXAMPLE.openai.azure.com:443/openai/v1",
        ):
            with self.subTest(endpoint=endpoint):
                self.settings.llm_base_url = endpoint
                self.assertTrue(self.settings.llm_uses_entra)
        for endpoint in (
            "http://example.openai.azure.com/openai/v1",
            "https://example.openai.azure.com.attacker.test/openai/v1",
            "https://exampleopenai.azure.com/openai/v1",
            "https://example.services.ai.azure.com:8443/openai/v1",
            "https://user@example.openai.azure.com/openai/v1",
            "https://example.openai.azure.com/other",
            "https://example.openai.azure.com/openai/v1?redirect=elsewhere",
            "https://example.openai.azure.com/openai/v1#fragment",
            "https://api.openai.com/v1",
            "http://localhost:1234/v1",
        ):
            with self.subTest(endpoint=endpoint):
                self.settings.llm_base_url = endpoint
                self.assertFalse(self.settings.llm_uses_entra)


if __name__ == "__main__":
    unittest.main()
