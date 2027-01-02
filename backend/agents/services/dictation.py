"""The files that voice dictation runs on: downloaded once per machine, checked, then kept.

Dictation recognizes speech in the interface, with TinyASR built for WebAssembly, so no audio
leaves the machine. The engine and its models are not part of Agentango: the first time the user
dictates, the backend downloads them from pinned addresses, checks each against its sha256 and keeps
them in `AGENTANGO_DICTATION_DIR`, where every worktree and the installed app find them.

The download runs on its own thread and never touches the database.
"""

import gzip
import hashlib
import http.client
import os
import shutil
import threading
from dataclasses import dataclass
from pathlib import Path
from urllib.request import urlopen

from django.conf import settings

# The engine, at a commit of https://github.com/dkaraush/tinyasr (Apache-2.0), reads models of
# version 10, the ones of this revision of https://huggingface.co/TelegramMessenger/TinyASR.
TINYASR_COMMIT = "82df8aaa266baacd80f54f80459028dd24e55b31"
MODELS_REVISION = "688bb321efd4609a4ff1378647faba0a6ce4e48e"
ENGINE_URL = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{TINYASR_COMMIT}/web/"
MODELS_URL = f"https://huggingface.co/TelegramMessenger/TinyASR/resolve/{MODELS_REVISION}/models/"
LANGUAGE = "en"
TIMEOUT_SECONDS = 30
CHUNK_BYTES = 1 << 20


@dataclass(frozen=True)
class Asset:
    """`sha256` and `size` are of the bytes as downloaded, still gzipped when `gzipped`."""

    key: str
    name: str
    url: str
    sha256: str
    size: int
    gzipped: bool = False

    @property
    def file_name(self):
        # A new version of a file gets a new name, so the browser can keep each one for good.
        return f"{self.sha256[:16]}-{self.name}"


ASSETS = (
    Asset(
        "wasm",
        "tinyasr.wasm",
        ENGINE_URL + "tinyasr.wasm",
        "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
        885_977,
    ),
    # The same engine with relaxed SIMD, faster where the browser has it.
    Asset(
        "wasmRelaxed",
        "tinyasr-relaxed.wasm",
        ENGINE_URL + "tinyasr-relaxed.wasm",
        "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
        881_201,
    ),
    # English is in the model of English, Russian and Ukrainian.
    Asset(
        "model",
        "en-ru-uk.tzf",
        MODELS_URL + "en-ru-uk.tzf.gz",
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
        33_400_935,
        gzipped=True,
    ),
    # Silero VAD (MIT): where the speech is.
    Asset(
        "vad",
        "silero_vad.onnx",
        MODELS_URL + "silero_vad.onnx.gz",
        "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
        1_936_861,
        gzipped=True,
    ),
)


class DownloadError(Exception):
    pass


_lock = threading.Lock()
_thread = None
_received = 0
_error = None


def dictation_directory():
    return Path(settings.AGENTANGO_DICTATION_DIR)


def _path(asset):
    return dictation_directory() / asset.file_name


def _ready(asset):
    # A file only gets its name once its bytes were checked.
    return _path(asset).is_file()


def dictation_status():
    """What the interface needs to dictate, or how far the download is."""
    with _lock:
        running = _thread is not None and _thread.is_alive()
        received, error = _received, _error
    total = sum(asset.size for asset in ASSETS)
    if all(_ready(asset) for asset in ASSETS):
        state, received, error = "ready", total, None
    elif running:
        state = "downloading"
    elif error:
        state = "failed"
    else:
        state, received = "missing", 0
    return {
        "state": state,
        "language": LANGUAGE,
        "received": received,
        "total": total,
        "error": error,
        "files": {asset.key: asset.file_name for asset in ASSETS} if state == "ready" else None,
    }


def start_download():
    """Starts the download unless it runs or is done. Returns the status."""
    global _thread, _received, _error
    with _lock:
        running = _thread is not None and _thread.is_alive()
        if not running and not all(_ready(asset) for asset in ASSETS):
            _received, _error = 0, None
            _thread = threading.Thread(target=_download_all, name="dictation-download", daemon=True)
            _thread.start()
    return dictation_status()


def asset_path(file_name):
    """The path of a downloaded file, or None for any other name."""
    for asset in ASSETS:
        if asset.file_name == file_name and _ready(asset):
            return _path(asset)
    return None


def _download_all():
    global _error
    try:
        directory = dictation_directory()
        directory.mkdir(parents=True, exist_ok=True)
        for asset in ASSETS:
            if _ready(asset):
                _add_received(asset.size)
            else:
                _download(asset, directory)
        _remove_old_files(directory)
    # A connection that drops in the middle raises `IncompleteRead`, which is not an `OSError`.
    except (OSError, http.client.HTTPException, DownloadError) as error:
        with _lock:
            _error = _describe(error)


def _describe(error):
    if isinstance(error, DownloadError):
        return str(error)
    return "The speech model could not be downloaded. Check the connection and try again."


def _add_received(count):
    global _received
    with _lock:
        _received += count


def _download(asset, directory):
    partial = directory / f".{asset.file_name}.{os.getpid()}.part"
    unpacked = directory / f".{asset.file_name}.{os.getpid()}.unpacked"
    digest = hashlib.sha256()
    size = 0
    try:
        with urlopen(asset.url, timeout=TIMEOUT_SECONDS) as response, partial.open("wb") as file:
            while chunk := response.read(CHUNK_BYTES):
                size += len(chunk)
                if size > asset.size:
                    break
                digest.update(chunk)
                file.write(chunk)
                _add_received(len(chunk))
        if size != asset.size or digest.hexdigest() != asset.sha256:
            raise DownloadError(
                f"{asset.name} did not match its checksum. Try again; if it fails again, "
                "the file changed at its source."
            )
        if asset.gzipped:
            with gzip.GzipFile(partial, "rb") as source, unpacked.open("wb") as target:
                shutil.copyfileobj(source, target, CHUNK_BYTES)
            os.replace(unpacked, _path(asset))
        else:
            os.replace(partial, _path(asset))
    finally:
        partial.unlink(missing_ok=True)
        unpacked.unlink(missing_ok=True)


def _remove_old_files(directory):
    """The files of earlier versions."""
    current = {asset.file_name for asset in ASSETS}
    for path in directory.iterdir():
        if path.is_file() and not path.name.startswith(".") and path.name not in current:
            path.unlink(missing_ok=True)
