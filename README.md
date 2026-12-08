# Fabric IQ MCP Lab

A developer tool for testing the Fabric IQ MCP server, plus an example sales app (left) whose agents read governed data from a Power BI semantic model through the
Fabric IQ MCP server, with a live trace of everything that happens (right).

```
Next.js  ──SSE──>  FastAPI  ──>  Orchestrator agent  ──>  Sales Analysis Agent  ──MCP──>  Fabric IQ
                                        └──────── OpenAI-compatible LLM ────────┘
```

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

## MCP Lab

The app opens here. The **Sales Desk** button switches to the sales app.

The lab is for testing the Fabric IQ MCP server. Pick a workspace and a semantic model, then call any tool the server offers, with no LLM involved. The trace shows every MCP
request and response, without the access token. Each tool links to its documentation, and each run shows the
raw MCP request next to the raw result. The **Ask** tab runs an LLM agent against the selected model.

Workspaces are listed with the Fabric REST API, because the MCP server has no tool for that. Without
`Workspace.Read.All` the lab falls back to `DiscoverArtifacts`, which returns at most 50 items.

## Change the LLM

Set `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` in `.env`, then run `./Start-Stack.ps1` again.
Azure OpenAI / Foundry works through its `/openai/v1` endpoint. If the model rejects
`reasoning_effort` or `temperature`, leave those settings empty.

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
