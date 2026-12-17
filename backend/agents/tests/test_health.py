from django.test import TestCase


class HealthTests(TestCase):
    def test_health(self):
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"service": "agentango", "status": "ok", "mode": "development"},
        )

    def test_health_rejects_mutations(self):
        response = self.client.post("/api/health/")

        self.assertEqual(response.status_code, 405)
