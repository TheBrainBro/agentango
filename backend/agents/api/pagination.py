from rest_framework.exceptions import ValidationError


def page_limit(request, default=100, maximum=500):
    raw = request.query_params.get("limit", str(default))
    try:
        value = int(raw)
    except ValueError as error:
        raise ValidationError({"limit": "Limit must be an integer."}) from error
    if value < 1 or value > maximum:
        raise ValidationError({"limit": f"Limit must be between 1 and {maximum}."})
    return value


def positive_cursor(request, name):
    raw = request.query_params.get(name)
    if raw is None:
        return None
    try:
        value = int(raw)
    except ValueError as error:
        raise ValidationError({name: "Cursor must be an integer."}) from error
    if value < 0:
        raise ValidationError({name: "Cursor cannot be negative."})
    return value
