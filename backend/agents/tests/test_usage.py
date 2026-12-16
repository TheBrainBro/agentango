import importlib
from datetime import timedelta

from django.apps import apps
from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone

from agents.models import Agent, Event, Session, TurnUsage
from agents.services.agent_lifecycle import delete_agent
from agents.services.event_writer import EventInput, append_events
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session

backfill_migration = importlib.import_module("agents.migrations.0016_backfill_turn_usage")


def tokens(input_tokens=None, output=None, cache_read=None, cache_write=None, reasoning=None):
    return {
        "input": input_tokens,
        "output": output,
        "cacheRead": cache_read,
        "cacheWrite": cache_write,
        "reasoning": reasoning,
    }


def report_usage(session, *, occurred_at=None, cost=None, outcome="completed", **counts):
    return append_events(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        events=[
            EventInput(
                type="usage.reported",
                occurred_at=occurred_at or timezone.now(),
                payload={
                    "tokens": tokens(**counts),
                    "estimatedTurnCostUsd": cost,
                    "outcome": outcome,
                    "providerUsage": {},
                },
            )
        ],
    )[0]


def report_limit(session, **payload):
    append_events(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        events=[
            EventInput(
                type="rate_limit.reported",
                occurred_at=timezone.now(),
                payload={
                    "status": "allowed",
                    "rateLimitType": "five_hour",
                    "resetsAt": 4102444800,
                    "utilization": None,
                    **payload,
                },
            )
        ],
    )


class TurnUsageProjectionTests(TestCase):
    def setUp(self):
        self.project, _, self.agent, self.session = create_domain()

    def test_keeps_what_each_turn_used(self):
        event = report_usage(self.session, input_tokens=10, output=20, cost=0.25)

        usage = TurnUsage.objects.get(event=event)
        self.assertEqual((usage.input_tokens, usage.output_tokens), (10, 20))
        self.assertIsNone(usage.cache_read_tokens)
        self.assertEqual(usage.estimated_cost_usd, 0.25)
        self.assertEqual((usage.provider, usage.outcome), ("Simulator", "completed"))

    def test_rejects_a_report_it_cannot_read(self):
        cases = {
            "missing tokens": {"estimatedTurnCostUsd": None, "outcome": "completed"},
            "missing a kind of token": {
                "tokens": {"input": 1},
                "estimatedTurnCostUsd": None,
                "outcome": "completed",
            },
            "a negative count": {
                "tokens": tokens(input_tokens=-1),
                "estimatedTurnCostUsd": None,
                "outcome": "completed",
            },
            "a fraction of a token": {
                "tokens": tokens(input_tokens=1.5),
                "estimatedTurnCostUsd": None,
                "outcome": "completed",
            },
            "a negative cost": {
                "tokens": tokens(),
                "estimatedTurnCostUsd": -0.1,
                "outcome": "completed",
            },
            "an unknown outcome": {
                "tokens": tokens(),
                "estimatedTurnCostUsd": None,
                "outcome": "lost",
            },
        }
        for name, payload in cases.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                append_events(
                    project_id=self.project.id,
                    agent_id=self.agent.id,
                    session_id=self.session.id,
                    events=[
                        EventInput(
                            type="usage.reported", occurred_at=timezone.now(), payload=payload
                        )
                    ],
                )
        self.assertFalse(TurnUsage.objects.exists())
        self.assertFalse(Event.objects.filter(type="usage.reported").exists())

    def test_deleting_the_agent_deletes_its_usage(self):
        report_usage(self.session, output=5)
        end_session(self.session)

        delete_agent(project_id=self.project.id, agent_id=self.agent.id)

        self.assertFalse(TurnUsage.objects.exists())

    def test_deleting_the_project_deletes_its_usage(self):
        report_usage(self.session, output=5)
        end_session(self.session)

        delete_project(project_id=self.project.id)

        self.assertFalse(TurnUsage.objects.exists())


class UsageApiTests(TestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        self.other_agent = Agent.objects.create(
            project=self.project, repository=self.repository, name="Codex agent", provider="Codex"
        )
        self.other_session = Session.objects.create(
            project=self.project,
            agent=self.other_agent,
            provider="Codex",
            status="running",
            started_at=timezone.now(),
        )
        self.path = f"/api/v1/projects/{self.project.id}/usage/"

    def usage(self, query=""):
        response = self.client.get(self.path + query)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_adds_up_by_provider_agent_and_conversation(self):
        report_usage(self.session, input_tokens=10, output=20, cost=0.5, reasoning=3)
        report_usage(self.session, input_tokens=5, output=10, cost=0.25)
        report_usage(self.other_session, input_tokens=100, output=7, cache_read=50)

        usage = self.usage()

        self.assertEqual(usage["totals"]["turns"], 3)
        self.assertEqual(
            usage["totals"]["tokens"],
            tokens(input_tokens=115, output=37, cache_read=50, reasoning=3),
        )
        self.assertEqual(usage["totals"]["estimatedCostUsd"], 0.75)
        self.assertEqual(usage["totals"]["turnsWithCost"], 2)
        codex, simulator = usage["providers"]
        self.assertEqual(codex["provider"], "Codex")
        # Codex does not report a cost: it is unknown, not zero.
        self.assertIsNone(codex["estimatedCostUsd"])
        self.assertEqual(codex["turnsWithCost"], 0)
        self.assertEqual(simulator["tokens"]["input"], 15)
        self.assertEqual(
            [(row["agentName"], row["turns"]) for row in usage["agents"]],
            [("Alpha agent", 2), ("Codex agent", 1)],
        )
        self.assertEqual(
            {row["sessionId"]: row["turns"] for row in usage["sessions"]},
            {str(self.session.id): 2, str(self.other_session.id): 1},
        )
        self.assertEqual(len(usage["turns"]), 3)
        self.assertEqual(usage["turns"][0]["agentName"], "Codex agent")

    def test_counts_only_the_turns_of_the_period(self):
        report_usage(self.session, output=1, occurred_at=timezone.now() - timedelta(days=8))
        report_usage(self.session, output=2)
        since = (timezone.now() - timedelta(days=7)).isoformat()

        usage = self.usage(f"?since={since.replace('+', '%2B')}")

        self.assertEqual(usage["totals"]["tokens"]["output"], 2)
        self.assertEqual(self.usage()["totals"]["tokens"]["output"], 3)

    def test_an_empty_period_has_no_counts(self):
        usage = self.usage()

        self.assertEqual(usage["totals"]["turns"], 0)
        self.assertEqual(usage["totals"]["tokens"], tokens())
        self.assertIsNone(usage["totals"]["estimatedCostUsd"])
        self.assertEqual(usage["providers"], [])

    def test_rejects_a_period_it_cannot_read(self):
        for since in ("yesterday", "2026-12-01T00:00:00"):
            with self.subTest(since):
                response = self.client.get(f"{self.path}?since={since}")
                self.assertEqual(response.status_code, 400)

    def test_never_mixes_projects(self):
        other_project, _, _, other_session = create_domain("Beta")
        report_usage(other_session, output=99, cost=9.0)
        report_limit(other_session, rateLimitType="seven_day")
        report_usage(self.session, output=1)

        usage = self.usage()

        self.assertEqual(usage["totals"]["tokens"]["output"], 1)
        self.assertEqual(usage["rateLimits"], [])
        response = self.client.get(f"/api/v1/projects/{other_project.id}/usage/")
        self.assertEqual(response.json()["totals"]["tokens"]["output"], 99)

    def test_an_unknown_project_is_not_found(self):
        response = self.client.get("/api/v1/projects/00000000-0000-0000-0000-000000000000/usage/")

        self.assertEqual(response.status_code, 404)

    def test_gives_the_last_reading_of_each_limit(self):
        report_limit(self.session, rateLimitType="five_hour", status="allowed")
        report_limit(self.session, rateLimitType="seven_day", utilization=0.8)
        report_limit(self.session, rateLimitType="five_hour", status="allowed_warning")
        report_limit(
            self.other_session,
            rateLimitType="codex_primary",
            utilization=0.25,
            windowMinutes=300,
            limitName=None,
        )

        limits = self.usage()["rateLimits"]

        self.assertEqual(
            [(item["provider"], item["rateLimitType"], item["status"]) for item in limits],
            [
                ("Codex", "codex_primary", "allowed"),
                ("Simulator", "five_hour", "allowed_warning"),
                ("Simulator", "seven_day", "allowed"),
            ],
        )
        self.assertEqual(limits[0]["windowMinutes"], 300)
        # Not reported is not zero.
        self.assertIsNone(limits[1]["utilization"])
        self.assertEqual(limits[2]["utilization"], 0.8)
        self.assertIsNotNone(limits[0]["reportedAt"])


class BackfillTests(TestCase):
    def setUp(self):
        self.project, _, self.agent, self.session = create_domain()
        self.sequence = 0

    def old_report(self, session, usage, total_cost):
        """A report from before each turn had its own usage, which the projection never kept."""
        self.sequence += 1
        return Event.objects.create(
            project=session.project,
            agent=session.agent,
            session=session,
            session_sequence=self.sequence,
            project_sequence=self.sequence,
            type="usage.reported",
            origin="live",
            occurred_at=timezone.now(),
            payload={"usage": usage, "estimatedCostUsd": total_cost},
        )

    def test_keeps_the_turns_reported_before_with_the_cost_of_each(self):
        first = self.old_report(
            self.session,
            {
                "input_tokens": 22,
                "output_tokens": 8944,
                "cache_read_input_tokens": 554308,
                "cache_creation_input_tokens": 86759,
                "output_tokens_details": {"thinking_tokens": 2484},
            },
            0.98,
        )
        self.old_report(self.session, {"output_tokens": 100}, 2.92)
        # A new process began from zero.
        self.old_report(self.session, {"output_tokens": 50}, 0.4)
        self.old_report(self.session, {"output_tokens": 5}, None)

        backfill_migration.backfill(apps, None)
        # A second run finds nothing left to keep.
        backfill_migration.backfill(apps, None)

        rows = list(TurnUsage.objects.order_by("event__session_sequence"))
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0].event_id, first.id)
        self.assertEqual(
            (
                rows[0].input_tokens,
                rows[0].output_tokens,
                rows[0].cache_read_tokens,
                rows[0].cache_write_tokens,
                rows[0].reasoning_tokens,
            ),
            (22, 8944, 554308, 86759, 2484),
        )
        costs = [row.estimated_cost_usd for row in rows]
        self.assertAlmostEqual(costs[0], 0.98)
        self.assertAlmostEqual(costs[1], 1.94)
        self.assertAlmostEqual(costs[2], 0.4)
        self.assertIsNone(costs[3])
        self.assertEqual({row.outcome for row in rows}, {"unknown"})
