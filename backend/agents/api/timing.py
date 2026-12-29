import time

from asgiref.sync import iscoroutinefunction, markcoroutinefunction

from agents.services.timing import log_request

# Reading does not change anything: only the actions of the user are measured.
READ_METHODS = {"GET", "HEAD", "OPTIONS"}


class TimingMiddleware:
    """Logs how long each action takes, with `AGENTANGO_TIMING=1`. Otherwise it is not installed."""

    sync_capable = True
    async_capable = True

    def __init__(self, get_response):
        self.get_response = get_response
        if iscoroutinefunction(get_response):
            markcoroutinefunction(self)

    def __call__(self, request):
        if iscoroutinefunction(self):
            return self.__acall__(request)
        started = time.monotonic()
        response = self.get_response(request)
        if request.method not in READ_METHODS:
            log_request(request, response, started)
        return response

    async def __acall__(self, request):
        started = time.monotonic()
        response = await self.get_response(request)
        if request.method not in READ_METHODS:
            log_request(request, response, started)
        return response
