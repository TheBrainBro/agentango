from django.urls import include, path
from rest_framework.decorators import api_view
from rest_framework.response import Response


@api_view(["GET"])
def health(request):
    return Response({"service": "agentango", "status": "ok", "mode": "development"})


urlpatterns = [
    path("api/health/", health),
    path("api/v1/", include("agents.api.urls")),
]
