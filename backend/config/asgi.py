import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_application = get_asgi_application()

# Not at the top of the file: they use the models, which need the line above.
from agents.runtime.environment import release_environment  # noqa: E402
from agents.runtime.recovery import RecoverBeforeFirstRequest  # noqa: E402

release_environment()

application = RecoverBeforeFirstRequest(django_application)
