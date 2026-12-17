from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, OperationalError
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler


def error_response(code, message, *, status_code, fields=None):
    return Response(
        {"error": {"code": code, "message": message, "fields": fields or {}}},
        status=status_code,
    )


def api_exception_handler(exc, context):
    if isinstance(exc, DjangoValidationError):
        fields = getattr(exc, "message_dict", {})
        return error_response(
            "validation_error",
            " ".join(exc.messages),
            fields=fields,
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    if isinstance(exc, IntegrityError):
        return error_response(
            "conflict",
            "The request conflicts with existing data.",
            status_code=status.HTTP_409_CONFLICT,
        )
    if isinstance(exc, OperationalError):
        if "no such table" in str(exc).lower():
            return error_response(
                "database_not_initialized",
                "The local database is not initialized. Run make migrate.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return error_response(
            "database_unavailable",
            "The local database is temporarily unavailable.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    response = exception_handler(exc, context)
    if response is None:
        return None
    if isinstance(exc, ValidationError) and isinstance(response.data, dict):
        return error_response(
            "invalid_request",
            " ".join(
                f"{field}: {message}"
                for field, messages in response.data.items()
                for message in (messages if isinstance(messages, list) else [messages])
            ),
            fields=response.data,
            status_code=response.status_code,
        )
    detail = response.data.get("detail") if isinstance(response.data, dict) else response.data
    code = getattr(detail, "code", None) or {
        400: "invalid_request",
        403: "forbidden",
        404: "not_found",
        405: "method_not_allowed",
    }.get(response.status_code, "request_failed")
    message = str(detail) if detail else "The request could not be completed."
    response.data = {"error": {"code": code, "message": message, "fields": {}}}
    return response
