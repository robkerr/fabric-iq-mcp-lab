# MCP Lab

A developer tool for testing the Fabric IQ MCP server, plus an example sales app (left) whose agents read governed data from a Power BI semantic model through the
Fabric IQ MCP server, with a live trace of everything that happens (right).

```
Next.js  ──SSE──>  FastAPI  ──>  Orchestrator agent  ──>  Sales Analysis Agent  ──MCP──>  Fabric IQ
                                        └──────── OpenAI-compatible LLM ────────┘
```

![MCP Lab agentic view](screen_shots/mcp_lab_screen_agentic.png)

![MCP Lab tools view](screen_shots/mcp_lab_screen_tools.png)

## Run it

1. Copy `.env.example` to `.env` and fill in the Entra IDs.
2. Run `./Start-Stack.ps1`. It checks `.env`, then starts the stack with Docker, or with Podman if Docker isn't
   installed. `./Stop-Stack.ps1` stops it.
3. Open http://localhost:3000 (use `localhost`, not `127.0.0.1`, or the session cookie won't match).

Podman also needs a Compose provider (`winget install Docker.DockerCompose`) and a running machine
(`podman machine start`).

Sign-ins live in the backend's memory, so restarting the backend signs everyone out.

### Entra app registration

Single-tenant, public client (no secret; sign-in uses PKCE):

- Platform **Mobile and desktop applications**, redirect URI `http://localhost:8000/auth/callback`
- Delegated **Power BI Service** permissions: `Item.Read.All`, `Item.Execute.All`, and `Workspace.Read.All`
  for the MCP Lab's full workspace list (grant admin consent after adding it, then sign in again)

## Fabric IQ lab

The app opens here. The **Chat App** button switches to the example sales app;
its **Fabric IQ** button returns to the lab.

The lab is for testing the Fabric IQ MCP server. Pick a workspace and a semantic model, then call any tool the server offers, with no LLM involved. The trace shows every MCP
request and response, without the access token. Each tool links to its documentation, and each run shows the
raw MCP request next to the raw result. The **Ask** tab runs an LLM agent against the selected model.

The table picker loads only table names. Selecting a ValueSearch table loads that table's
column names and types on demand, in small pages so large models do not exceed Fabric's
schema-response limit. Loaded columns are reused until the semantic model changes.
Schema-loading failures show an error with a retry button; a table with no columns keeps
the column picker disabled.

Workspaces are listed with the Fabric REST API, because the MCP server has no tool for that. Without
`Workspace.Read.All` the lab falls back to `DiscoverArtifacts`, which returns at most 50 items.

## Change the LLM

Set `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` in `.env`, then run `./Start-Stack.ps1` again.
A nonempty `LLM_API_KEY` is always used, with no automatic fallback if it fails.
With a blank key, public Azure OpenAI / Foundry endpoints
(`https://<resource>.openai.azure.com/openai/v1` or
`https://<resource>.services.ai.azure.com/openai/v1`) use Microsoft Entra ID instead.
Other endpoints, including local models, keep their existing no-key behavior.
If the model rejects `reasoning_effort` or `temperature`, leave those settings empty.

### Keyless Azure OpenAI / Foundry

For example:

```dotenv
LLM_BASE_URL=https://<resource>.services.ai.azure.com/openai/v1
LLM_MODEL=gpt-4.1
LLM_API_KEY=
LLM_REASONING_EFFORT=
LLM_TEMPERATURE=0
```

The backend uses `DefaultAzureCredential` with scope
`https://cognitiveservices.azure.com/.default`. Tokens are cached and refreshed automatically;
do not paste an access token into `LLM_API_KEY`.
The backend identity needs inference permissions on the Foundry resource, for example
**Cognitive Services OpenAI User**. This is separate from the browser's Entra app registration:
Fabric still runs as each signed-in user, while LLM requests use the backend identity.
No key or local-auth setting needs to be enabled in Azure.

**Local Docker / Podman:** a host `az login` does not sign in the Linux container.
Use the optional development image, which installs Azure CLI in its own Python environment:

```powershell
# First use, or when Azure asks you to sign in again:
.\Start-Stack.ps1 -AzureLogin
# Later starts reuse that container's cached sign-in:
.\Start-Stack.ps1 -AzureCli
# Stop either configuration:
.\Stop-Stack.ps1
```

Complete the device-code sign-in in your browser using an identity with inference permissions.
`-AzureLogin` uses `ENTRA_TENANT_ID` as the sign-in directory and includes `-AzureCli`.
Azure CLI credentials are stored in the dedicated `azure-cli-cache` named volume, not in
the image or repository. Treat this volume as sensitive. Stopping the stack preserves it.
To sign out, run:

```powershell
podman compose -f docker-compose.yml -f docker-compose.azure-cli.yml run --rm --no-deps backend az logout
```

Replace `podman` with `docker` when using Docker. Do not mount a host's entire Azure
credential directory into the container.

**Azure hosting:** use the default production image and enable a managed identity on the
backend host, granting that identity inference permissions on the Foundry resource.
For a user-assigned managed identity, pass its client ID as `AZURE_CLIENT_ID` in the
backend environment. Azure CLI and developer credential volumes are not needed.
Workload identity is also supported through the standard Azure Identity environment settings.

Missing credentials, expired sign-ins, or denied inference permissions appear as errors in
the existing request trace and backend logs; a keyless request never falls back to a dummy key.

### Podman DNS

The backend's Compose configuration enables `edns0` so larger Azure DNS responses work
through Podman's DNS forwarder. Without it, Fabric and Foundry hostnames can fail with
`Temporary failure in name resolution` even when Windows and the Podman VM resolve them.
After changing this option, recreate the backend with `.\Start-Stack.ps1 -AzureCli`
for the keyless development setup; the cached Azure CLI sign-in is preserved.

## Code map

| Path | What it does |
|---|---|
| `backend/app/main.py`, `auth.py` | The HTTP host: sign-in and the streaming chat endpoint |
| `backend/app/lab.py` | The MCP Lab: Fabric REST lists and direct MCP tool calls |
| `backend/app/streaming.py` | Runs work as the signed-in user and streams its trace |
| `backend/app/agents/orchestrator.py` | Top-level agent that delegates and writes the answer |
| `backend/app/agents/specialists.py` | One specialist agent per MCP server |
| `backend/app/agents/mcp.py` | MCP connection, made as the signed-in user |
| `backend/app/agents/middleware.py`, `tracing.py` | Turn real agent, LLM and MCP activity into trace events |

## Add another MCP server

Append a `Specialist` in `specialists.py` (URL, allowed tools, instructions) and add its token to
`RunContext.tokens` in `main.py`. The orchestrator sees it as a new tool, and the trace picks it up.

## Moving to Foundry hosted agents

`agents/` has no FastAPI dependency and `build_orchestrator()` returns a standard Microsoft Agent
Framework `Agent`. To host it:

- Serve it with `ResponsesHostServer` (`agent-framework-foundry-hosting`), using a per-request factory
  so each run gets its own user's MCP connection.
- The caller's `Authorization` header does not reach a hosted container. Forward the user's Fabric token
  in an `x-client-*` header, or use Foundry-managed user delegation.
- Keep FastAPI as the sign-in front end. The live trace needs a new transport, such as OpenTelemetry.
