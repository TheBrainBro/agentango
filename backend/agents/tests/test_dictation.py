import gzip
import hashlib
import http.client
import io
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from django.test import Client, SimpleTestCase, override_settings

from agents.services import dictation
from agents.services.dictation import Asset

ENGINE = b"\x00asm engine"
MODEL = b"model weights " * 100
MODEL_GZ = gzip.compress(MODEL)


def asset(key, name, content, gzipped=False):
    return Asset(
        key,
        name,
        f"https://example.test/{name}",
        hashlib.sha256(content).hexdigest(),
        len(content),
        gzipped,
    )


ASSETS = (
    asset("wasm", "tinyasr.wasm", ENGINE),
    asset("model", "en.tzf", MODEL_GZ, gzipped=True),
)
SERVED = {"https://example.test/tinyasr.wasm": ENGINE, "https://example.test/en.tzf": MODEL_GZ}


def serve(files):
    def urlopen(url, timeout):
        if url not in files:
            raise OSError("offline")
        return io.BytesIO(files[url])

    return urlopen


class DictationTests(SimpleTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.enterContext(override_settings(AGENTANGO_DICTATION_DIR=folder.name))
        self.enterContext(mock.patch.object(dictation, "ASSETS", ASSETS))
        self.enterContext(mock.patch.multiple(dictation, _thread=None, _received=0, _error=None))
        self.client = Client()

    def download(self, files=SERVED):
        with mock.patch.object(dictation, "urlopen", serve(files)):
            response = self.client.post("/api/v1/dictation/")
            dictation._thread.join(timeout=5)
        return response

    def status(self):
        return self.client.get("/api/v1/dictation/").json()

    def test_says_the_model_is_missing_before_the_first_download(self):
        status = self.status()

        self.assertEqual(status["state"], "missing")
        self.assertEqual(status["language"], "en")
        self.assertEqual(status["total"], len(ENGINE) + len(MODEL_GZ))
        self.assertIsNone(status["files"])

    def test_downloads_checks_and_unpacks_the_files(self):
        self.assertEqual(self.download().status_code, 200)
        status = self.status()

        self.assertEqual(status["state"], "ready")
        self.assertEqual(status["received"], status["total"])
        model = status["files"]["model"]
        self.assertTrue(model.endswith("-en.tzf"))
        self.assertEqual((self.folder / model).read_bytes(), MODEL)
        self.assertEqual(
            sorted(path.name for path in self.folder.iterdir()), sorted(status["files"].values())
        )

    def test_serves_a_downloaded_file_for_good(self):
        self.download()
        name = self.status()["files"]["wasm"]

        response = self.client.get(f"/api/v1/dictation/files/{name}/")

        self.assertEqual(b"".join(response.streaming_content), ENGINE)
        self.assertEqual(response["Content-Type"], "application/wasm")
        self.assertIn("immutable", response["Cache-Control"])

    def test_serves_no_other_file(self):
        self.download()
        (self.folder / "secret_key").write_text("key")

        for name in ("secret_key", "..%2Fsecret_key", "0000000000000000-tinyasr.wasm"):
            with self.subTest(name):
                self.assertEqual(
                    self.client.get(f"/api/v1/dictation/files/{name}/").status_code, 404
                )

    def test_keeps_no_file_that_does_not_match_its_checksum(self):
        self.download({**SERVED, "https://example.test/en.tzf": gzip.compress(b"tampered")})
        status = self.status()

        self.assertEqual(status["state"], "failed")
        self.assertIn("checksum", status["error"])
        self.assertEqual([path.name for path in self.folder.iterdir()], [ASSETS[0].file_name])

    def test_says_when_the_download_fails_and_can_try_again(self):
        self.download({})
        failed = self.status()
        self.download()

        self.assertEqual(failed["state"], "failed")
        self.assertIn("connection", failed["error"])
        self.assertEqual(self.status()["state"], "ready")

    def test_says_when_the_connection_drops_in_the_middle(self):
        class Dropped(io.BytesIO):
            def read(self, size=-1):
                raise http.client.IncompleteRead(b"partial", 10)

        with mock.patch.object(dictation, "urlopen", lambda url, timeout: Dropped()):
            self.client.post("/api/v1/dictation/")
            dictation._thread.join(timeout=5)

        self.assertEqual(self.status()["state"], "failed")
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_removes_the_files_of_an_earlier_version(self):
        self.folder.mkdir(exist_ok=True)
        (self.folder / "0123456789abcdef-en.tzf").write_bytes(b"old")

        self.download()

        self.assertNotIn("0123456789abcdef-en.tzf", [path.name for path in self.folder.iterdir()])

    def test_a_second_request_does_not_download_again(self):
        self.download()

        with mock.patch.object(
            dictation, "urlopen", side_effect=AssertionError("downloaded again")
        ):
            status = self.client.post("/api/v1/dictation/").json()

        self.assertEqual(status["state"], "ready")
