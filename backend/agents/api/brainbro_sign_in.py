"""Where BrainBro sends the browser back after the user allows Agentango.

It is a page for the browser, not the API: it comes from BrainBro, so it has no CSRF token, and the
`state` that Agentango gave BrainBro is what proves that this sign-in was started here."""

from django.http import HttpResponse
from django.urls import reverse
from django.utils.html import format_html
from django.views.decorators.http import require_GET

from agents.mcp.connections import connections
from agents.services.brainbro import BrainBroError
from agents.services.brainbro_auth import cancel_sign_in, finish_sign_in

DENIED = "BrainBro was not connected: the access was not allowed in BrainBro."


def callback_url(request):
    """The address of this backend that BrainBro sends the browser back to."""
    path = reverse("brainbro-callback")
    base = connections.base_url
    return f"{base}{path}" if base else request.build_absolute_uri(path)


@require_GET
def brainbro_callback_view(request):
    state = request.GET.get("state", "")
    if request.GET.get("error"):
        cancel_sign_in(state)
        return _page("BrainBro is not connected", DENIED, status=400)
    try:
        finish_sign_in(state=state, code=request.GET.get("code", ""), issuer=request.GET.get("iss"))
    except BrainBroError as error:
        return _page("BrainBro is not connected", str(error), status=400)
    return _page(
        "BrainBro is connected",
        "You can close this tab and go back to Agentango. Your agents now use BrainBro as memory.",
    )


def _page(title, message, status=200):
    body = format_html(
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>{}</title>"
        "<style>body{{font:16px system-ui,sans-serif;max-width:32rem;margin:15vh auto;"
        "padding:0 1.5rem;color:#1f2328}}</style></head>"
        "<body><h1>{}</h1><p>{}</p></body></html>",
        title,
        title,
        message,
    )
    response = HttpResponse(body, status=status)
    # The address had a one-time code: nothing here is cached or sent on.
    response["Cache-Control"] = "no-store"
    response["Referrer-Policy"] = "no-referrer"
    return response
