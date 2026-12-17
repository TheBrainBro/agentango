import time

from asgiref.sync import sync_to_async
from django.http import HttpResponse
from django.test import RequestFactory, TestCase, override_settings

from agents.api.timing import TimingMiddleware
from agents.services.event_stream import stream_events

from .factories import create_domain
from .test_event_stream import report, take


class StreamTimingTests(TestCase):
    def setUp(self):
        self.project, _, _, self.session = create_domain("Alpha")

    @override_settings(AGENTANGO_TIMING=True)
    async def test_logs_how_long_each_event_took_without_its_content(self):
        await sync_to_async(report)(self.session, "Secret summary")

        with self.assertLogs("agentango.timing", "INFO") as logs:
            await take(stream_events({self.project.id: 0}, poll_interval=0), 1)

        [line] = logs.output
        self.assertIn("event activity.reported", line)
        self.assertRegex(line, r"written=\d+ms sent=\d+ms")
        self.assertNotIn("Secret", line)

    @override_settings(AGENTANGO_TIMING=False)
    async def test_logs_nothing_by_default(self):
        await sync_to_async(report)(self.session, "1")

        with self.assertNoLogs("agentango.timing"):
            await take(stream_events({self.project.id: 0}, poll_interval=0), 1)


class RequestTimingTests(TestCase):
    def test_logs_the_route_of_an_action_and_how_long_it_took(self):
        request = RequestFactory().post("/api/v1/projects/1/approvals/2/resolve/")
        request.resolver_match = type("Match", (), {"route": "projects/<uuid:project_id>/"})()

        def view(_request):
            time.sleep(0.01)
            return HttpResponse(status=202)

        with self.assertLogs("agentango.timing", "INFO") as logs:
            TimingMiddleware(view)(request)

        [line] = logs.output
        self.assertIn("request POST projects/<uuid:project_id>/ status=202", line)
        self.assertRegex(line, r"took=\d+ms")

    def test_does_not_log_reads(self):
        request = RequestFactory().get("/api/v1/projects/")

        with self.assertNoLogs("agentango.timing"):
            TimingMiddleware(lambda _request: HttpResponse())(request)
