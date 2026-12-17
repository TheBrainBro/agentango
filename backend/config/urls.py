from django.conf import settings
from django.urls import include, path, re_path
from rest_framework.decorators import api_view
from rest_framework.response import Response

from config.frontend import frontend


@api_view(["GET"])
def health(request):
    return Response(
        {
            "service": "agentango",
            "status": "ok",
            "mode": "installed" if settings.AGENTANGO_INSTALLED else "development",
        }
    )


urlpatterns = [
    path("api/health/", health),
    path("api/v1/", include("agents.api.urls")),
    # Everything else is the interface, when the installed app serves it.
    re_path(r"^(?!api/)(?P<path>.*)$", frontend),
]
