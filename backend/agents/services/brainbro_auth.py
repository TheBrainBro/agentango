"""Sign in to BrainBro with OAuth, and the token that every call to BrainBro uses.

BrainBro follows the authorization of MCP: OAuth 2.1 with PKCE, apps that register themselves, and
metadata that finds all of it from the MCP address alone.

1. `start_sign_in` finds the authorization server of the MCP address, registers Agentango there
   (once for each return address) and gives the page of BrainBro where the user allows it.
2. BrainBro sends the browser back to Agentango with a one-time code. `finish_sign_in` swaps it for
   an access token, which lasts an hour, and a refresh token.
3. `credentials` gives the token to use, renewed before it expires. BrainBro replaces both tokens
   on every renewal, so one renewal runs at a time, and the agents never hold a token of their own:
   they reach BrainBro through Agentango (`agents.mcp.brainbro_proxy`).

When BrainBro refuses the refresh token, the sign-in expired or the user disconnected Agentango in
BrainBro: the account is marked as signed out until the user connects again.

Disconnecting, or connecting again in another way, ends the old sign-in in BrainBro too
(`revoke`, RFC 7009), so Agentango leaves its *Connected apps*. When BrainBro has no revocation
endpoint or cannot be reached, Agentango still disconnects, and the user disconnects it in BrainBro.

Everything here can take seconds: never call it inside a database transaction."""

import base64
import hashlib
import json
import secrets
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass, field, replace
from datetime import timedelta
from urllib.parse import urlencode, urlsplit

from django.utils import timezone

from agents.models import BrainBroAccount, BrainBroAuth

from .brainbro import (
    CHECK_TIMEOUT_SECONDS,
    USER_AGENT,
    BrainBroError,
    Unauthorized,
    account,
    clean_url,
    delete_account,
    is_safe,
    open_url,
    save_account,
    save_signed_in_account,
)

CLIENT_NAME = "Agentango"
# How long the user has to allow Agentango in BrainBro.
SIGN_IN_LIFETIME = timedelta(minutes=10)
# Renewed this long before it expires, so a call never starts with a token about to end.
REFRESH_MARGIN = timedelta(minutes=2)
# When BrainBro does not say how long a token lasts.
DEFAULT_LIFETIME = timedelta(hours=1)
MAX_PENDING_SIGN_INS = 20

NOT_CONNECTED = "BrainBro is not connected. Connect it in Settings, BrainBro memory."
SIGNED_OUT = (
    "The BrainBro sign-in expired or was disconnected in BrainBro. Connect again in Settings, "
    "BrainBro memory."
)
NO_OAUTH = "This BrainBro does not offer sign-in for apps. Use a personal token."
SIGN_IN_GONE = "This sign-in expired or was not started by Agentango. Connect again from Settings."


class SignedOut(BrainBroError):
    """BrainBro refused the refresh token or the client."""


@dataclass(frozen=True)
class Client:
    """Agentango as an app registered in a BrainBro."""

    client_id: str
    token_endpoint: str
    redirect_uri: str
    revocation_endpoint: str = ""


@dataclass(frozen=True)
class _SignIn:
    url: str
    resource: str
    issuer: str
    client: Client
    verifier: str
    started_at: object = field(default_factory=timezone.now)


class _SignIns:
    """The sign-ins waiting for BrainBro, only in memory: one that outlives the backend is
    started again."""

    def __init__(self):
        self._pending = {}
        self._lock = threading.Lock()

    def add(self, sign_in):
        state = secrets.token_urlsafe(32)
        with self._lock:
            self._forget_old()
            self._pending[state] = sign_in
        return state

    def take(self, state):
        """The sign-in of `state`, once, or None when it is unknown or too old."""
        with self._lock:
            self._forget_old()
            return self._pending.pop(state or "", None)

    def clear(self):
        with self._lock:
            self._pending.clear()

    def _forget_old(self):
        oldest = timezone.now() - SIGN_IN_LIFETIME
        for state, sign_in in list(self._pending.items()):
            if sign_in.started_at < oldest:
                del self._pending[state]
        while len(self._pending) >= MAX_PENDING_SIGN_INS:
            del self._pending[next(iter(self._pending))]


sign_ins = _SignIns()
_refresh_lock = threading.Lock()


def start_sign_in(url, redirect_uri):
    """The address of the page of BrainBro where the user allows Agentango. BrainBro sends the
    browser back to `redirect_uri`, an address of this backend."""
    url = clean_url(url)
    protected = _get_json(_well_known(url, "oauth-protected-resource"))
    servers = protected.get("authorization_servers")
    if not isinstance(servers, list) or not servers or not isinstance(servers[0], str):
        raise BrainBroError(NO_OAUTH)
    issuer = servers[0].rstrip("/")
    _require_safe(issuer)
    metadata = _get_json(_well_known(issuer, "oauth-authorization-server"))
    authorize = metadata.get("authorization_endpoint")
    token_endpoint = metadata.get("token_endpoint")
    methods = metadata.get("code_challenge_methods_supported")
    if not isinstance(authorize, str) or not isinstance(token_endpoint, str):
        raise BrainBroError(NO_OAUTH)
    if isinstance(methods, list) and "S256" not in methods:
        raise BrainBroError(NO_OAUTH)
    _require_safe(authorize)
    _require_safe(token_endpoint)
    client = _known_client(url, token_endpoint, redirect_uri) or _register(
        metadata.get("registration_endpoint"), token_endpoint, redirect_uri
    )
    client = replace(client, revocation_endpoint=_revocation_endpoint(metadata))
    resource = protected.get("resource") if isinstance(protected.get("resource"), str) else url
    verifier = secrets.token_urlsafe(64)
    state = sign_ins.add(_SignIn(url, resource, issuer, client, verifier))
    query = {
        "response_type": "code",
        "client_id": client.client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": _challenge(verifier),
        "code_challenge_method": "S256",
        "state": state,
        "resource": resource,
    }
    scopes = protected.get("scopes_supported") or metadata.get("scopes_supported")
    if isinstance(scopes, list) and scopes:
        query["scope"] = " ".join(str(scope) for scope in scopes)
    separator = "&" if "?" in authorize else "?"
    return f"{authorize}{separator}{urlencode(query)}"


def finish_sign_in(*, state, code, issuer=None):
    """Swap the code that BrainBro sent back for the tokens, and connect BrainBro with them."""
    sign_in = sign_ins.take(state)
    if sign_in is None:
        raise BrainBroError(SIGN_IN_GONE)
    if issuer and issuer.rstrip("/") != sign_in.issuer:
        raise BrainBroError("The answer came from another server than the BrainBro you entered.")
    if not code:
        raise BrainBroError(SIGN_IN_GONE)
    try:
        tokens = _token_request(
            sign_in.client.token_endpoint,
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": sign_in.client.redirect_uri,
                "client_id": sign_in.client.client_id,
                "code_verifier": sign_in.verifier,
                "resource": sign_in.resource,
            },
        )
    except SignedOut as error:
        raise BrainBroError("BrainBro did not accept the sign-in. Connect again.") from error
    if not tokens.get("refresh_token"):
        raise BrainBroError("BrainBro did not give a refresh token, so the sign-in cannot last.")
    with _refresh_lock:
        ended = save_signed_in_account(
            url=sign_in.url,
            token=tokens["access_token"],
            refresh_token=tokens["refresh_token"],
            expires_at=_expires_at(tokens),
            client=sign_in.client,
        )
    revoke(ended)


def connect_with_token(*, url, token=None):
    """`save_account`, and the end in BrainBro of the sign-in it replaced."""
    with _refresh_lock:
        ended = save_account(url=url, token=token)
    revoke(ended)


def disconnect():
    """Disconnect BrainBro, and end its sign-in there. Return whether BrainBro ended it: when it
    did not, Agentango is still listed in BrainBro under *Connected apps*."""
    # A renewal replaces the refresh token: wait for it, so BrainBro gets the last one.
    with _refresh_lock:
        ended = delete_account()
    return revoke(ended)


def revoke(ended):
    """Ask BrainBro to end `ended`, a sign-in that Agentango stopped using. Return whether it did.
    Never raise: Agentango has already forgotten the tokens."""
    if ended is None:
        return False
    form = {
        "token": ended.refresh_token,
        "token_type_hint": "refresh_token",
        "client_id": ended.client_id,
    }
    try:
        _post(
            ended.revocation_endpoint,
            urlencode(form).encode(),
            "application/x-www-form-urlencoded",
            answer_needed=False,
        )
    except BrainBroError:
        return False
    return True


def cancel_sign_in(state):
    sign_ins.take(state)


def credentials(rejected=None):
    """The address of BrainBro and the token to call it with. With OAuth, the token is renewed when
    it is about to expire, or when it is `rejected`, the one that BrainBro just refused.

    Raise `BrainBroError` when BrainBro is not connected, and `SignedOut` when its sign-in
    ended."""
    connected = _usable(account())
    if connected.auth == BrainBroAuth.TOKEN or _fresh(connected, rejected):
        return connected.url, connected.token
    with _refresh_lock:
        # Another call may have renewed it while this one waited.
        connected = _usable(account())
        if connected.auth == BrainBroAuth.TOKEN or _fresh(connected, rejected):
            return connected.url, connected.token
        return connected.url, _refresh(connected)


def call_with_credentials(call):
    """`call(url, token)`, again with a renewed token when BrainBro refuses a token of OAuth."""
    url, token = credentials()
    try:
        return call(url, token)
    except Unauthorized:
        if account_auth() != BrainBroAuth.OAUTH:
            raise
    url, token = credentials(rejected=token)
    try:
        return call(url, token)
    except Unauthorized as error:
        raise SignedOut(SIGNED_OUT) from error


def account_auth():
    connected = account()
    return connected.auth if connected else None


def _usable(connected):
    if connected is None:
        raise BrainBroError(NOT_CONNECTED)
    if connected.signed_out:
        raise SignedOut(SIGNED_OUT)
    return connected


def _fresh(connected, rejected):
    if rejected is not None and connected.token == rejected:
        return False
    return connected.expires_at is not None and (
        connected.expires_at - REFRESH_MARGIN > timezone.now()
    )


def _refresh(connected):
    try:
        tokens = _token_request(
            connected.token_endpoint,
            {
                "grant_type": "refresh_token",
                "refresh_token": connected.refresh_token,
                "client_id": connected.client_id,
            },
        )
    except SignedOut:
        BrainBroAccount.objects.filter(
            id=connected.id, refresh_token=connected.refresh_token
        ).update(signed_out=True)
        raise
    # Only if nobody connected again meanwhile.
    BrainBroAccount.objects.filter(id=connected.id, refresh_token=connected.refresh_token).update(
        token=tokens["access_token"],
        refresh_token=tokens.get("refresh_token") or connected.refresh_token,
        expires_at=_expires_at(tokens),
    )
    return tokens["access_token"]


def _known_client(url, token_endpoint, redirect_uri):
    """The app that Agentango registered before in this BrainBro, for the same return address."""
    connected = account()
    if (
        connected is not None
        and connected.auth == BrainBroAuth.OAUTH
        and connected.client_id
        and connected.token_endpoint == token_endpoint
        and connected.redirect_uri == redirect_uri
        and urlsplit(connected.url).netloc == urlsplit(url).netloc
    ):
        return Client(connected.client_id, token_endpoint, redirect_uri)
    return None


def _revocation_endpoint(metadata):
    """The revocation endpoint of the metadata, or blank: without one, Agentango still signs in."""
    endpoint = metadata.get("revocation_endpoint")
    return endpoint if isinstance(endpoint, str) and is_safe(endpoint) else ""


def _register(endpoint, token_endpoint, redirect_uri):
    if not isinstance(endpoint, str):
        raise BrainBroError(NO_OAUTH)
    _require_safe(endpoint)
    registered = _post(
        endpoint,
        json.dumps(
            {
                "client_name": CLIENT_NAME,
                "redirect_uris": [redirect_uri],
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                # A public client: it has no secret to keep.
                "token_endpoint_auth_method": "none",
            }
        ).encode(),
        "application/json",
    )
    client_id = registered.get("client_id")
    if not isinstance(client_id, str) or not client_id:
        raise BrainBroError("BrainBro did not register Agentango. Try again later.")
    return Client(client_id, token_endpoint, redirect_uri)


def _token_request(endpoint, form):
    tokens = _post(
        endpoint,
        urlencode({key: value for key, value in form.items() if value}).encode(),
        "application/x-www-form-urlencoded",
    )
    if not isinstance(tokens.get("access_token"), str) or not tokens["access_token"]:
        raise BrainBroError("BrainBro answered the sign-in in a way Agentango does not understand.")
    return tokens


def _expires_at(tokens):
    seconds = tokens.get("expires_in")
    if isinstance(seconds, int) and not isinstance(seconds, bool) and seconds > 0:
        return timezone.now() + timedelta(seconds=seconds)
    return timezone.now() + DEFAULT_LIFETIME


def _challenge(verifier):
    digest = hashlib.sha256(verifier.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def _well_known(url, name):
    """RFC 8414 and RFC 9728: the metadata of `url` goes between its host and its path."""
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}/.well-known/{name}{parts.path.rstrip('/')}"


def _require_safe(url):
    if not is_safe(url):
        raise BrainBroError(f"BrainBro gave an address without https, so it is not used: {url}")


def _get_json(url):
    return _send(urllib.request.Request(url, headers=_headers(), method="GET"))


def _post(url, body, content_type, answer_needed=True):
    headers = {**_headers(), "Content-Type": content_type}
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    return _send(request, answer_needed)


def _headers():
    return {"Accept": "application/json", "User-Agent": USER_AGENT}


def _send(request, answer_needed=True):
    host = urlsplit(request.full_url).netloc
    try:
        # Its discovery can move to another host, and these requests carry no token in headers.
        with open_url(request, CHECK_TIMEOUT_SECONDS, same_origin=False) as response:
            answer = _json(response.read())
    except urllib.error.HTTPError as error:
        answer = _json(error.read())
        if error.code == 404 and request.get_method() == "GET":
            raise BrainBroError(NO_OAUTH) from error
        if answer.get("error") in {"invalid_grant", "invalid_client", "unauthorized_client"}:
            raise SignedOut(SIGNED_OUT) from error
        detail = answer.get("error_description") or answer.get("error") or f"error {error.code}"
        raise BrainBroError(f"BrainBro refused the sign-in: {detail}") from error
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise BrainBroError(f"Could not reach BrainBro at {host}.") from error
    if not answer and answer_needed:
        raise BrainBroError(NO_OAUTH)
    return answer


def _json(body):
    try:
        answer = json.loads(body or b"{}")
    except ValueError:
        return {}
    return answer if isinstance(answer, dict) else {}
