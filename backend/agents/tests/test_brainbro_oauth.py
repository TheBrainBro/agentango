import base64
import hashlib
import json
import threading
from datetime import timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from django.test import Client, TestCase, TransactionTestCase
from django.utils import timezone

from agents.mcp.connections import Caller, connections
from agents.models import BrainBroAccount
from agents.services.brainbro import (
    BrainBroError,
    Memory,
    account,
    check_connection,
    delete_account,
    memory_for,
    save_account,
    save_project_memory,
)
from agents.services.brainbro_auth import (
    NO_OAUTH,
    SIGN_IN_GONE,
    SIGNED_OUT,
    SignedOut,
    call_with_credentials,
    credentials,
    sign_ins,
    start_sign_in,
)

from .factories import create_domain
from .test_brainbro import FakeBrainBro

CALLBACK = "http://127.0.0.1:8123/api/v1/settings/brainbro/sign-in/callback/"
ORIGIN = "http://127.0.0.1:5173"


class FakeAuthorizationServer(FakeBrainBro):
    """A BrainBro that lets apps sign in with OAuth, as the real one does: dynamic registration,
    PKCE, and refresh tokens that are replaced, with the access token, on every renewal.

    `revoke()` is the user disconnecting Agentango in BrainBro, and `expire()` an access token
    that ran out of time. Agentango ends its own sign-in at the revocation endpoint (RFC 7009),
    unless `revocation` is False; `revocation_status` makes that endpoint fail."""

    def __init__(self, oauth=True, expires_in=3600, revocation=True, revocation_status=200):
        super().__init__()
        self.oauth = oauth
        self.expires_in = expires_in
        self.revocation = revocation
        self.revocation_status = revocation_status
        self.registrations = []
        self.token_requests = []
        self.revocations = []
        self.codes = {}
        self.issued = 0
        self.access = None
        self.refresh = None
        self.revoked = False
        self.lock = threading.Lock()

    def handle_get(self, handler):
        path = urlsplit(handler.path).path
        if not self.oauth:
            return self.reply(handler, 404, {})
        if path == "/.well-known/oauth-protected-resource/api/mcp":
            return self.reply(
                handler,
                200,
                {
                    "resource": self.url,
                    "authorization_servers": [self.base],
                    "scopes_supported": ["brainbro"],
                },
            )
        if path == "/.well-known/oauth-authorization-server":
            return self.reply(
                handler,
                200,
                {
                    "issuer": self.base,
                    "authorization_endpoint": f"{self.base}/oauth/authorize",
                    "token_endpoint": f"{self.base}/oauth/token/",
                    "registration_endpoint": f"{self.base}/oauth/register/",
                    "code_challenge_methods_supported": ["S256"],
                    **(
                        {"revocation_endpoint": f"{self.base}/oauth/revoke/"}
                        if self.revocation
                        else {}
                    ),
                },
            )
        return self.reply(handler, 404, {})

    def handle_post(self, handler):
        path = urlsplit(handler.path).path
        length = int(handler.headers.get("Content-Length", 0))
        body = handler.rfile.read(length)
        if path == "/oauth/register/":
            registration = json.loads(body)
            self.registrations.append(registration)
            client_id = f"client-{len(self.registrations)}"
            return self.reply(handler, 201, {"client_id": client_id, **registration})
        if path == "/oauth/token/":
            form = {key: values[0] for key, values in parse_qs(body.decode()).items()}
            self.token_requests.append(form)
            return self.reply(handler, *self.tokens(form))
        if path == "/oauth/revoke/":
            form = {key: values[0] for key, values in parse_qs(body.decode()).items()}
            self.revocations.append(form)
            return self.end_sign_in(handler, form)
        message = json.loads(body or b"{}")
        self.requests.append((message, handler.headers))
        if handler.headers.get("Authorization") != f"Bearer {self.access}":
            handler.send_response(401)
            handler.end_headers()
            return
        self.answer(handler, message)

    def authorize(self, authorization_url):
        """What the browser brings back after the user allows Agentango in BrainBro."""
        query = {
            key: values[0] for key, values in parse_qs(urlsplit(authorization_url).query).items()
        }
        code = f"code-{len(self.codes) + 1}"
        self.codes[code] = query
        return {"code": code, "state": query["state"], "iss": self.base}

    def tokens(self, form):
        with self.lock:
            if form.get("grant_type") == "authorization_code":
                asked = self.codes.pop(form.get("code"), None)
                digest = hashlib.sha256(form.get("code_verifier", "").encode()).digest()
                challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
                if (
                    asked is None
                    or asked["client_id"] != form.get("client_id")
                    or asked["redirect_uri"] != form.get("redirect_uri")
                    or asked["code_challenge"] != challenge
                ):
                    return 400, {"error": "invalid_grant"}
            elif form.get("grant_type") == "refresh_token":
                if self.revoked or form.get("refresh_token") != self.refresh:
                    return 400, {"error": "invalid_grant", "error_description": "Invalid."}
            else:
                return 400, {"error": "unsupported_grant_type"}
            self.issued += 1
            self.access, self.refresh = f"access-{self.issued}", f"refresh-{self.issued}"
            return 200, {
                "access_token": self.access,
                "token_type": "Bearer",
                "expires_in": self.expires_in,
                "refresh_token": self.refresh,
                "scope": "brainbro",
            }

    def end_sign_in(self, handler, form):
        if self.revocation_status != 200:
            return self.reply(handler, self.revocation_status, {"error": "server_error"})
        # As the RFC asks, an unknown token also gets 200, and changes nothing.
        if form.get("token") in {self.refresh, self.access} and form.get("client_id"):
            self.revoke()
        handler.send_response(200)
        handler.send_header("Content-Length", "0")
        handler.end_headers()

    def revoke(self):
        self.revoked = True
        self.access = None

    def expire(self):
        self.access = "nobody-has-it"

    @staticmethod
    def reply(handler, status, answer):
        body = json.dumps(answer).encode()
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Content-Length", str(len(body)))
        handler.end_headers()
        handler.wfile.write(body)


def known_port(test):
    port = patch.object(connections, "_port", 8123)
    port.start()
    test.addCleanup(port.stop)


def sign_in(brainbro, client=None):
    """Sign in as the user would: Settings, BrainBro, and back to Agentango."""
    address = start_sign_in(brainbro.url, CALLBACK)
    query = brainbro.authorize(address)
    response = (client or Client()).get("/api/v1/settings/brainbro/sign-in/callback/", query)
    return address, response


class SignInTests(TestCase):
    def setUp(self):
        sign_ins.clear()
        known_port(self)
        self.project, *_ = create_domain()

    def test_connects_brainbro_without_copying_a_token(self):
        with FakeAuthorizationServer() as brainbro:
            address, response = sign_in(brainbro)

        self.assertEqual(response.status_code, 200)
        self.assertIn("BrainBro is connected", response.content.decode())
        self.assertEqual(response["Cache-Control"], "no-store")
        registration = brainbro.registrations[0]
        self.assertEqual(registration["client_name"], "Agentango")
        self.assertEqual(registration["redirect_uris"], [CALLBACK])
        self.assertEqual(registration["token_endpoint_auth_method"], "none")
        query = parse_qs(urlsplit(address).query)
        self.assertTrue(address.startswith(f"{brainbro.base}/oauth/authorize?"))
        self.assertEqual(query["client_id"], ["client-1"])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        self.assertEqual(query["resource"], [brainbro.url])
        self.assertEqual(query["scope"], ["brainbro"])
        connected = account()
        self.assertEqual((connected.auth, connected.url), ("oauth", brainbro.url))
        self.assertEqual((connected.token, connected.refresh_token), ("access-1", "refresh-1"))
        self.assertGreater(connected.expires_at, timezone.now() + timedelta(minutes=50))
        self.assertEqual(memory_for(self.project.id), Memory())

    def test_the_api_says_how_it_is_connected_and_never_gives_the_tokens(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)

        state = Client().get("/api/v1/settings/brainbro/", HTTP_ORIGIN=ORIGIN)

        self.assertEqual(state.json()["auth"], "oauth")
        self.assertFalse(state.json()["signedOut"])
        self.assertNotIn("access-1", state.content.decode())
        self.assertNotIn("refresh-1", state.content.decode())

    def test_signing_in_again_reuses_the_registered_app(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            sign_in(brainbro)

        self.assertEqual(len(brainbro.registrations), 1)
        self.assertEqual(account().token, "access-2")

    def test_the_api_starts_the_sign_in(self):
        client = Client(enforce_csrf_checks=True)
        csrf = client.get("/api/v1/csrf/", HTTP_ORIGIN=ORIGIN).json()["csrfToken"]

        with FakeAuthorizationServer() as brainbro:
            response = client.post(
                "/api/v1/settings/brainbro/sign-in/",
                data=json.dumps({"url": brainbro.url}),
                content_type="application/json",
                HTTP_ORIGIN=ORIGIN,
                HTTP_X_CSRFTOKEN=csrf,
            )
            without_oauth = FakeAuthorizationServer(oauth=False)
            with without_oauth:
                refused = client.post(
                    "/api/v1/settings/brainbro/sign-in/",
                    data=json.dumps({"url": without_oauth.url}),
                    content_type="application/json",
                    HTTP_ORIGIN=ORIGIN,
                    HTTP_X_CSRFTOKEN=csrf,
                )

        self.assertEqual(response.status_code, 200)
        address = response.json()["authorizationUrl"]
        self.assertIn("/oauth/authorize?", address)
        # BrainBro sends the browser back to this backend.
        self.assertEqual(parse_qs(urlsplit(address).query)["redirect_uri"], [CALLBACK])
        self.assertEqual(refused.status_code, 502)
        self.assertEqual(refused.json()["error"]["message"], NO_OAUTH)
        # Nothing is saved until BrainBro sends the user back.
        self.assertFalse(BrainBroAccount.objects.exists())

    def test_refuses_a_sign_in_that_agentango_did_not_start(self):
        with FakeAuthorizationServer() as brainbro:
            query = brainbro.authorize(start_sign_in(brainbro.url, CALLBACK))
            forged = Client().get(
                "/api/v1/settings/brainbro/sign-in/callback/", {**query, "state": "other"}
            )
            first = Client().get("/api/v1/settings/brainbro/sign-in/callback/", query)
            again = Client().get("/api/v1/settings/brainbro/sign-in/callback/", query)

        self.assertEqual(forged.status_code, 400)
        self.assertIn(SIGN_IN_GONE, forged.content.decode())
        self.assertEqual(first.status_code, 200)
        # A state works once.
        self.assertEqual(again.status_code, 400)

    def test_refuses_an_answer_from_another_server(self):
        with FakeAuthorizationServer() as brainbro:
            query = brainbro.authorize(start_sign_in(brainbro.url, CALLBACK))
            response = Client().get(
                "/api/v1/settings/brainbro/sign-in/callback/",
                {**query, "iss": "https://evil.example"},
            )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(BrainBroAccount.objects.exists())

    def test_says_when_the_user_did_not_allow_it(self):
        with FakeAuthorizationServer() as brainbro:
            query = brainbro.authorize(start_sign_in(brainbro.url, CALLBACK))
            response = Client().get(
                "/api/v1/settings/brainbro/sign-in/callback/",
                {"error": "access_denied", "state": query["state"]},
            )

        self.assertEqual(response.status_code, 400)
        self.assertIn("not allowed", response.content.decode())
        self.assertFalse(BrainBroAccount.objects.exists())

    def test_brainbro_without_sign_in_for_apps(self):
        with (
            FakeAuthorizationServer(oauth=False) as brainbro,
            self.assertRaisesMessage(BrainBroError, NO_OAUTH),
        ):
            start_sign_in(brainbro.url, CALLBACK)

    def test_a_personal_token_replaces_the_sign_in(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)

        save_account(url="https://brainbro.example/api/mcp", token="personal")

        connected = account()
        self.assertEqual((connected.auth, connected.token), ("token", "personal"))
        self.assertEqual((connected.refresh_token, connected.client_id), ("", ""))


class DisconnectTests(TestCase):
    """Disconnecting in Agentango ends the sign-in in BrainBro too, when BrainBro allows it."""

    def setUp(self):
        sign_ins.clear()
        known_port(self)

    def disconnect(self):
        client = Client(enforce_csrf_checks=True)
        csrf = client.get("/api/v1/csrf/", HTTP_ORIGIN=ORIGIN).json()["csrfToken"]
        return client.delete(
            "/api/v1/settings/brainbro/", HTTP_ORIGIN=ORIGIN, HTTP_X_CSRFTOKEN=csrf
        )

    def test_ends_the_sign_in_in_brainbro(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            response = self.disconnect()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"revoked": True})
        self.assertFalse(BrainBroAccount.objects.exists())
        self.assertEqual(
            brainbro.revocations,
            [{"token": "refresh-1", "token_type_hint": "refresh_token", "client_id": "client-1"}],
        )
        self.assertTrue(brainbro.revoked)

    def test_disconnects_even_when_brainbro_fails(self):
        with FakeAuthorizationServer(revocation_status=503) as brainbro:
            sign_in(brainbro)
            response = self.disconnect()

        self.assertEqual(response.json(), {"revoked": False})
        self.assertFalse(BrainBroAccount.objects.exists())
        self.assertEqual(len(brainbro.revocations), 1)
        self.assertFalse(brainbro.revoked)

    def test_disconnects_when_brainbro_cannot_be_reached(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
        # The server is gone.
        response = self.disconnect()

        self.assertEqual(response.json(), {"revoked": False})
        self.assertFalse(BrainBroAccount.objects.exists())

    def test_a_brainbro_without_revocation_keeps_the_old_behavior(self):
        with FakeAuthorizationServer(revocation=False) as brainbro:
            sign_in(brainbro)
            response = self.disconnect()

        self.assertEqual(response.json(), {"revoked": False})
        self.assertFalse(BrainBroAccount.objects.exists())
        self.assertEqual(account(), None)
        self.assertEqual(brainbro.revocations, [])

    def test_a_signed_out_sign_in_is_not_revoked(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            BrainBroAccount.objects.update(signed_out=True)
            response = self.disconnect()

        self.assertEqual(response.json(), {"revoked": False})
        self.assertEqual(brainbro.revocations, [])

    def test_a_personal_token_is_not_revoked(self):
        with FakeAuthorizationServer() as brainbro:
            save_account(url=brainbro.url, token="personal")
            response = self.disconnect()

        self.assertEqual(response.json(), {"revoked": False})
        self.assertEqual(brainbro.revocations, [])

    def test_signing_in_again_ends_the_old_sign_in(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            sign_in(brainbro)

            found = call_with_credentials(check_connection)

        self.assertEqual([form["token"] for form in brainbro.revocations], ["refresh-1"])
        # The new sign-in still works.
        self.assertEqual(found["readOnlyTools"], ["get_item", "search_items"])
        self.assertEqual(account().refresh_token, "refresh-2")

    def test_a_personal_token_ends_the_sign_in_it_replaces(self):
        client = Client(enforce_csrf_checks=True)
        csrf = client.get("/api/v1/csrf/", HTTP_ORIGIN=ORIGIN).json()["csrfToken"]
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            response = client.put(
                "/api/v1/settings/brainbro/",
                data=json.dumps({"url": brainbro.url, "token": "personal"}),
                content_type="application/json",
                HTTP_ORIGIN=ORIGIN,
                HTTP_X_CSRFTOKEN=csrf,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["auth"], "token")
        self.assertEqual([form["token"] for form in brainbro.revocations], ["refresh-1"])
        self.assertTrue(brainbro.revoked)


class RefreshTests(TestCase):
    def setUp(self):
        sign_ins.clear()
        known_port(self)
        self.project, *_ = create_domain()

    def expire_locally(self):
        BrainBroAccount.objects.update(expires_at=timezone.now() + timedelta(seconds=30))

    def test_renews_the_token_before_it_expires(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            self.expire_locally()

            url, token = credentials()
            again = credentials()

        self.assertEqual((url, token), (brainbro.url, "access-2"))
        self.assertEqual(again, (brainbro.url, "access-2"))
        refreshes = [
            form for form in brainbro.token_requests if form["grant_type"] != "authorization_code"
        ]
        self.assertEqual(len(refreshes), 1)
        self.assertEqual(refreshes[0]["refresh_token"], "refresh-1")
        self.assertEqual(refreshes[0]["client_id"], "client-1")
        self.assertEqual(account().refresh_token, "refresh-2")

    def test_renews_the_token_that_brainbro_refuses(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            brainbro.expire()

            found = call_with_credentials(check_connection)

        self.assertEqual(found["readOnlyTools"], ["get_item", "search_items"])
        self.assertEqual(account().token, "access-2")

    def test_says_when_the_sign_in_was_disconnected_in_brainbro(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            brainbro.revoke()
            self.expire_locally()

            with self.assertRaisesMessage(SignedOut, SIGNED_OUT):
                credentials()
            asked = len(brainbro.token_requests)
            with self.assertRaisesMessage(SignedOut, SIGNED_OUT):
                credentials()

        # Once signed out, BrainBro is not asked again.
        self.assertEqual(len(brainbro.token_requests), asked)
        self.assertTrue(account().signed_out)
        self.assertIsNone(memory_for(self.project.id))
        state = Client().get("/api/v1/settings/brainbro/", HTTP_ORIGIN=ORIGIN).json()
        self.assertTrue(state["signedOut"])
        memory = Client().get(f"/api/v1/projects/{self.project.id}/memory/", HTTP_ORIGIN=ORIGIN)
        self.assertFalse(memory.json()["connected"])

    def test_the_collections_say_when_the_sign_in_ended(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            brainbro.revoke()
            response = Client().get("/api/v1/settings/brainbro/collections/", HTTP_ORIGIN=ORIGIN)

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["error"]["message"], SIGNED_OUT)

    def test_connecting_again_after_a_disconnection(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            brainbro.revoke()
            self.expire_locally()
            with self.assertRaises(SignedOut):
                credentials()
            brainbro.revoked = False

            sign_in(brainbro)

        self.assertFalse(account().signed_out)
        self.assertEqual(memory_for(self.project.id), Memory())


class ConcurrentRefreshTests(TransactionTestCase):
    def setUp(self):
        sign_ins.clear()
        known_port(self)

    def test_one_renewal_at_a_time(self):
        """BrainBro replaces both tokens on every renewal: two at once would sign Agentango out."""
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            BrainBroAccount.objects.update(expires_at=timezone.now())
            found = []
            threads = [
                threading.Thread(target=lambda: found.append(credentials())) for _ in range(4)
            ]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()

        self.assertEqual({token for _url, token in found}, {"access-2"})
        refreshes = [
            form for form in brainbro.token_requests if form["grant_type"] != "authorization_code"
        ]
        self.assertEqual(len(refreshes), 1)


class ProxyTests(TransactionTestCase):
    """The providers reach BrainBro through Agentango, which adds the token."""

    path = "/api/v1/brainbro/mcp/"

    def setUp(self):
        sign_ins.clear()
        known_port(self)
        self.project, _repository, self.agent, _session = create_domain()
        self.token = connections.open(Caller(self.project.id, self.agent.id))
        self.addCleanup(connections.close, self.token)

    def call(self, message, token=None, **headers):
        return Client().post(
            self.path,
            data=json.dumps(message),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token or self.token}",
            HTTP_ACCEPT="application/json, text/event-stream",
            **headers,
        )

    def tools(self):
        return self.call({"jsonrpc": "2.0", "id": 7, "method": "tools/list", "params": {}})

    def test_forwards_the_requests_with_the_token_of_brainbro(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            response = self.tools()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Mcp-Session-Id"], "session-1")
        self.assertEqual(response.json()["id"], 7)
        self.assertEqual(response.json()["result"]["tools"][0]["name"], "search_items")
        message, headers = brainbro.requests[-1]
        self.assertEqual(message["method"], "tools/list")
        self.assertEqual(headers["Authorization"], "Bearer access-1")
        self.assertEqual(headers["User-Agent"], "Agentango/0.1")

    def test_works_with_a_personal_token(self):
        with FakeBrainBro() as brainbro:
            save_account(url=brainbro.url, token="personal")
            response = self.tools()

        self.assertEqual(response.status_code, 200)
        _message, headers = brainbro.requests[-1]
        self.assertEqual(headers["Authorization"], "Bearer personal")

    def test_conversations_go_on_after_the_token_expires(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            self.assertEqual(self.tools().status_code, 200)
            brainbro.expire()

            response = self.tools()

        self.assertEqual(response.status_code, 200)
        self.assertIn("result", response.json())
        _message, headers = brainbro.requests[-1]
        self.assertEqual(headers["Authorization"], "Bearer access-2")

    def test_says_when_the_sign_in_was_disconnected_in_brainbro(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            brainbro.revoke()

            response = self.tools()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["error"]["message"], SIGNED_OUT)
        self.assertTrue(account().signed_out)

    def test_disconnecting_in_agentango_stops_it(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            delete_account()

            response = self.tools()

        self.assertIn("not connected", response.json()["error"]["message"])
        self.assertEqual(brainbro.requests, [])

    def test_only_for_projects_that_use_brainbro(self):
        save_project_memory(project_id=self.project.id, enabled=False)
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)

            response = self.tools()

        self.assertIn("does not use BrainBro", response.json()["error"]["message"])
        self.assertEqual(brainbro.requests, [])

    def test_refuses_anyone_but_the_providers(self):
        with FakeAuthorizationServer() as brainbro:
            sign_in(brainbro)
            unknown = self.call({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, "other")
            browser = self.call(
                {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, HTTP_ORIGIN=ORIGIN
            )
            stream = Client().get(self.path, HTTP_AUTHORIZATION=f"Bearer {self.token}")

        self.assertEqual(unknown.status_code, 401)
        self.assertEqual(browser.status_code, 403)
        self.assertEqual(stream.status_code, 405)
        self.assertEqual(brainbro.requests, [])
