"""The built interface, served by the installed app from the same address as the API."""

import mimetypes
from pathlib import Path

from django.conf import settings
from django.http import Http404, HttpResponse

# Scripts only from the app itself, never inline: text that an agent, an issue or a pull request
# writes can never run as code. Images may come from any https address, as the ones in Markdown do.
# The desktop app reaches its notifications through `ipc:`. WebAssembly may compile, for the speech
# recognition of dictation: it runs no JavaScript.
CONTENT_SECURITY_POLICY = "; ".join(
    (
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data:",
        "connect-src 'self' ipc: http://ipc.localhost",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    )
)
NOT_BUILT = "The interface of Agentango is not built. Stop it and run `make start` again.\n"


def frontend(request, path):
    # `make dev` serves the interface with Vite, on its own port.
    if not settings.AGENTANGO_INSTALLED:
        raise Http404
    root = Path(settings.AGENTANGO_FRONTEND_DIR).resolve()
    file = (root / path).resolve()
    if path and file.is_file() and file.is_relative_to(root):
        response = _file(file)
        if path.startswith("assets/"):
            # Vite puts a hash of their content in their names.
            response["Cache-Control"] = "public, max-age=31536000, immutable"
        elif file.suffix == ".html":
            # Pages such as `island.html` name the assets of the current build.
            response["Cache-Control"] = "no-cache"
        return response
    # Any other address opens the app, which has a single page.
    index = root / "index.html"
    if not index.is_file():
        return HttpResponse(NOT_BUILT, status=503, content_type="text/plain")
    response = _file(index)
    response["Cache-Control"] = "no-cache"
    return response


def _file(path):
    # Read whole: the files of the build are small, and a streamed file would block the server.
    content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    response = HttpResponse(path.read_bytes(), content_type=content_type)
    response["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    return response
