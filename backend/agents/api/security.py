from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import PermissionDenied


def validate_local_origin(request):
    origin = request.headers.get("Origin")
    if not origin:
        return
    parsed = urlparse(origin)
    if parsed.hostname not in {"127.0.0.1", "localhost"}:
        raise PermissionDenied("The request origin is not local.", code="invalid_origin")
    if origin not in settings.AGENTANGO_ALLOWED_ORIGINS:
        raise PermissionDenied("The request origin is not allowed.", code="invalid_origin")


class LocalSessionAuthentication(SessionAuthentication):
    """Apply origin checks and CSRF protection even without a signed-in user."""

    def authenticate(self, request):
        validate_local_origin(request)
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            self.enforce_csrf(request)
        return AnonymousUser(), None
