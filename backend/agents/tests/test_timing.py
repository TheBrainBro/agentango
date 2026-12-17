import json
import time

from asgiref.sync import sync_to_async
from django.http import HttpResponse
from django.test import Client, RequestFactory, TestCase, override_settings

from agents.api.timing import TimingMiddleware
from agents.services.event_stream import encode_sse, stream_events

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

    def test_tells_the_interface_when_each_event_left_only_when_measuring(self):
        [event] = report(self.session, "1")

        with override_settings(AGENTANGO_TIMING=True):
            self.assertIn("sentAt", json.loads(encode_sse(event).split("data: ", 1)[1]))
        with override_settings(AGENTANGO_TIMING=False):
            self.assertNotIn("sentAt", json.loads(encode_sse(event).split("data: ", 1)[1]))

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


class InterfaceTimingTests(TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.project, _, _, _ = create_domain("Alpha")
        self.csrf = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin).json()["csrfToken"]

    def report(self, samples):
        return self.client.post(
            "/api/v1/timing/",
            data=json.dumps({"samples": samples}),
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def sample(self, **changes):
        return {
            "projectId": str(self.project.id),
            "projectSequence": 3,
            "type": "message.created",
            "receivedMs": 12,
            "shownMs": 40,
            **changes,
        }

    @override_settings(AGENTANGO_TIMING=True)
    def test_logs_when_the_interface_received_and_showed_each_event(self):
        with self.assertLogs("agentango.timing", "INFO") as logs:
            response = self.report([self.sample()])

        self.assertEqual(response.status_code, 204)
        [line] = logs.output
        self.assertIn(f"shown message.created project={self.project.id} sequence=3", line)
        self.assertIn("received=12ms shown=40ms", line)

    @override_settings(AGENTANGO_TIMING=True)
    def test_refuses_a_report_that_is_not_a_measurement(self):
        self.assertEqual(self.report([self.sample(receivedMs="soon")]).status_code, 400)

    @override_settings(AGENTANGO_TIMING=False)
    def test_does_not_exist_unless_measuring(self):
        self.assertEqual(self.report([self.sample()]).status_code, 404)
