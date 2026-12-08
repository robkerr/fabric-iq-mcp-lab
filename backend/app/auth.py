"""Entra ID sign-in (authorization code + PKCE).

The browser only ever holds an opaque session cookie. Tokens stay in this
process's memory, so restarting the backend signs everyone out.
"""

import asyncio
import secrets
from dataclasses import dataclass

import msal
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse

from .config import settings

COOKIE = "fiq_session"
STATE_COOKIE = "fiq_login"


@dataclass
class User:
    name: str
    email: str
    client: msal.PublicClientApplication
    account: dict

    async def fabric_token(self) -> str:
        """A delegated token: Fabric sees this user, not a service account."""
        result = await asyncio.to_thread(
            self.client.acquire_token_silent, [settings.fabric_scope], account=self.account
        )
        if not result or "access_token" not in result:
            raise RuntimeError("Your sign-in has expired. Sign in again.")
        return result["access_token"]


_sessions: dict[str, User] = {}
_pending: dict[str, tuple[msal.PublicClientApplication, dict]] = {}

router = APIRouter()


def current_user(request: Request) -> User:
    user = _sessions.get(request.cookies.get(COOKIE, ""))
    if not user:
        raise HTTPException(401, "Sign in first")
    return user


@router.get("/auth/login")
def login():
    if not (settings.entra_client_id and settings.entra_tenant_id):
        raise HTTPException(500, "Set ENTRA_TENANT_ID and ENTRA_CLIENT_ID in .env")
    client = msal.PublicClientApplication(
        settings.entra_client_id,
        authority=f"https://login.microsoftonline.com/{settings.entra_tenant_id}",
    )
    # select_account makes it easy to switch users for the row-level security demo.
    flow = client.initiate_auth_code_flow(
        [settings.fabric_scope], redirect_uri=settings.auth_redirect_uri, prompt="select_account"
    )
    while len(_pending) >= 50:  # drop the oldest abandoned sign-ins
        _pending.pop(next(iter(_pending)))
    _pending[flow["state"]] = (client, flow)
    response = RedirectResponse(flow["auth_uri"])
    response.set_cookie(STATE_COOKIE, flow["state"], httponly=True, samesite="lax", max_age=900)
    return response


@router.get("/auth/callback")
def callback(request: Request):
    state = request.query_params.get("state", "")
    pending = _pending.pop(state, None)
    if not pending or request.cookies.get(STATE_COOKIE) != state:
        raise HTTPException(400, "This sign-in attempt has expired. Start again from the app.")
    client, flow = pending
    result = client.acquire_token_by_auth_code_flow(flow, dict(request.query_params))
    if "access_token" not in result:
        raise HTTPException(401, result.get("error_description", "Sign-in failed"))

    claims = result.get("id_token_claims", {})
    email = claims.get("preferred_username", "")
    session_id = secrets.token_urlsafe(32)
    _sessions.pop(request.cookies.get(COOKIE, ""), None)
    _sessions[session_id] = User(claims.get("name") or email, email, client, client.get_accounts()[0])
    response = RedirectResponse(settings.frontend_url)
    response.set_cookie(COOKIE, session_id, httponly=True, samesite="lax")
    response.delete_cookie(STATE_COOKIE)
    return response


@router.post("/auth/logout")
def logout(request: Request):
    _sessions.pop(request.cookies.get(COOKIE, ""), None)
    response = JSONResponse({"ok": True})
    response.delete_cookie(COOKIE)
    return response
