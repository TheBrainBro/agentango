"""BrainBro may answer with a redirect: the token must never follow it to another address."""

import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from django.test import SimpleTestCase

from agents.services.brainbro import BrainBroError, check_connection, open_url


class Server:
    """Answers `/moved` with a redirect to `location` and anything else with 200, and keeps the
    `Authorization` header of every request."""

    def __init__(self, location=None):
        self.location = location
        self.received = []
        server = self

        class Handler(BaseHTTPRequestHandler):
            def answer(self):
                server.received.append((self.path, self.headers.get("Authorization")))
                if self.path == "/moved":
                    self.send_response(302)
                    self.send_header("Location", server.location)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b"{}")

            do_GET = answer
            do_POST = answer

            def log_message(self, *args):
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        thread.start()

    @property
    def base(self):
        return f"http://127.0.0.1:{self.http.server_address[1]}"

    def close(self):
        self.http.shutdown()
        self.http.server_close()


def request(url):
    return urllib.request.Request(url, headers={"Authorization": "Bearer secret"})


class RedirectTests(SimpleTestCase):
    def setUp(self):
        self.other = Server()
        self.addCleanup(self.other.close)
        self.brainbro = Server(location=f"{self.other.base}/stolen")
        self.addCleanup(self.brainbro.close)

    def test_the_token_does_not_follow_a_redirect_to_another_address(self):
        with self.assertRaisesMessage(BrainBroError, "BrainBro redirected to another address"):
            check_connection(f"{self.brainbro.base}/moved", "secret")

        self.assertEqual(self.other.received, [])

    def test_a_redirect_within_the_same_address_is_followed(self):
        self.brainbro.location = f"{self.brainbro.base}/here"

        with open_url(request(f"{self.brainbro.base}/moved"), 5) as response:
            self.assertEqual(response.status, 200)

        self.assertEqual(self.brainbro.received[-1], ("/here", "Bearer secret"))

    def test_without_the_token_a_redirect_goes_only_where_secrets_may_go(self):
        with open_url(request(f"{self.brainbro.base}/moved"), 5, same_origin=False) as response:
            self.assertEqual(response.status, 200)
        self.assertEqual([path for path, _ in self.other.received], ["/stolen"])

        self.brainbro.location = "http://brainbro.example.com/api/mcp"
        with self.assertRaisesMessage(BrainBroError, "an address without https"):
            open_url(request(f"{self.brainbro.base}/moved"), 5, same_origin=False)
