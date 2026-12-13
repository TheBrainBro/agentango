import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_application = get_asgi_application()

# Not at the top of the file: it uses the models, which need the line above.
from agents.runtime.recovery import RecoverBeforeFirstRequest  # noqa: E402

application = RecoverBeforeFirstRequest(django_application)
