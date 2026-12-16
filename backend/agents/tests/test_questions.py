import asyncio
import json
import uuid
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import AssistantMessage
from claude_agent_sdk.types import TextBlock, ToolUseBlock
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TransactionTestCase
from django.utils import timezone

from agents.models import Agent, Event, Question, Repository, RuntimeStatus, Session
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider, _question_answers
from agents.runtime.questions import QuestionReply, check_answers, question
from agents.runtime.recovery import recover_interrupted_sessions
from agents.runtime.service import resolve_question, send_instruction
from agents.services.agent_lifecycle import delete_agent

from .factories import create_domain
from .test_claude_code import FakeClaudeClient, result

MOCK_CODEX = str(Path(__file__).with_name("mock_codex_app_server.py"))

ASKED = {
    "questions": [
        {
            "question": "Which base?",
            "header": "Base",
            "options": [
                {"label": "develop", "description": "The default"},
                {"label": "main", "description": "Production"},
            ],
            "multiSelect": False,
        },
        {
            "question": "Which checks?",
            "header": "Checks",
            "options": [
                {"label": "lint", "description": ""},
                {"label": "tests", "description": ""},
            ],
            "multiSelect": True,
        },
    ]
}


class CheckAnswersTests(SimpleTestCase):
    def test_accepts_only_complete_answers(self):
        options = [{"label": "a"}, {"label": "b"}]
        one = question("One?", options=options)
        several = question("Several?", options=options, multi_select=True)
        closed = question("Closed?", options=options, allow_other=False)

        self.assertEqual(
            check_answers([one, several], [["own text "], ["a", "b", " "]]),
            [["own text"], ["a", "b"]],
        )
        for questions, answers in (
            ([one, several], [["a"]]),
            ([one], [[" "]]),
            ([one], [["a", "b"]]),
            ([closed], [["c"]]),
        ):
            with self.subTest(answers=answers), self.assertRaises(ValidationError):
                check_answers(questions, answers)


class CodexAnswerTests(SimpleTestCase):
    def test_returns_the_label_as_codex_wrote_it(self):
        questions = [{"id": "base", "options": [{"label": "develop "}, {"label": "main"}]}]

        self.assertEqual(
            _question_answers(questions, QuestionReply(answers=[["develop"]])),
            {"base": {"answers": ["develop "]}},
        )


class DirectSupervisor:
    """Runs what the service sends to the provider in the loop of the test."""

    def __init__(self, provider, loop):
        self.provider = provider
        self.loop = loop

    def get(self, _session_id):
        return self.provider

    def submit(self, _provider, coroutine):
        asyncio.run_coroutine_threadsafe(coroutine, self.loop)


class QuestionTestCase(TransactionTestCase):
    provider_name = "Claude Code"

    def setUp(self):
        self.project, repository, self.agent, self.session = create_domain()
        Agent.objects.filter(id=self.agent.id).update(provider=self.provider_name)
        Repository.objects.filter(id=repository.id).update(local_path=str(Path(__file__).parent))
        Session.objects.filter(id=self.session.id).update(
            provider=self.provider_name, origin="live", status=RuntimeStatus.STARTING
        )
        self.scope = {
            "project_id": self.project.id,
            "agent_id": self.agent.id,
            "session_id": self.session.id,
        }
        self.arguments = (self.session.id, self.project.id, self.agent.id, Path(__file__).parent)

    def run_until_asked(self, provider, instruction, then):
        """Start a turn that asks, call `then` with the question and wait for the turn."""

        async def scenario():
            task = asyncio.create_task(provider.start(instruction, "command-1"))
            for _ in range(300):
                asked = await Question.objects.filter(session=self.session).afirst()
                if asked:
                    break
                await asyncio.sleep(0.01)
            self.assertIsNotNone(asked)
            supervisor = DirectSupervisor(provider, asyncio.get_running_loop())
            with patch("agents.runtime.service.supervisor", supervisor):
                await then(asked)
                await asyncio.wait_for(task, timeout=5)

        async_to_sync(scenario)()
        self.session.refresh_from_db()

    def resolve(self, **reply):
        async def then(asked):
            await sync_to_async(resolve_question)(
                **self.scope, question_id=asked.id, command_id=uuid.uuid4(), **reply
            )

        return then

    def events(self, event_type):
        return Event.objects.filter(session=self.session, type=event_type).order_by(
            "session_sequence"
        )

    def last_reply(self):
        return self.events("message.created").filter(payload__role="assistant").last().payload


class ClaudeCodeQuestionTests(QuestionTestCase):
    def setUp(self):
        super().setUp()
        self.results = []

    def ask(self, then):
        provider = self.provider = ClaudeCodeProvider(*self.arguments)

        async def receive_response(_client):
            yield AssistantMessage(
                content=[ToolUseBlock(id="1", name="AskUserQuestion", input=ASKED)], model="mock"
            )
            answer = await provider._can_use_tool("AskUserQuestion", ASKED, None)
            self.results.append(answer)
            if provider.stopping:
                yield result(is_error=True)
                return
            yield AssistantMessage(content=[TextBlock(text="Done")], model="mock")
            yield result()

        with (
            patch("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient),
            patch.object(FakeClaudeClient, "receive_response", receive_response),
        ):
            self.run_until_asked(provider, "go", then)

    def test_the_agent_receives_the_answers_and_continues(self):
        self.ask(self.resolve(resolution="answered", answers=[["staging"], ["lint", "tests"]]))

        self.assertEqual(self.results[0].behavior, "allow")
        self.assertEqual(
            self.results[0].updated_input,
            {
                **ASKED,
                "answers": {"Which base?": "staging", "Which checks?": ["lint", "tests"]},
            },
        )
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(self.last_reply()["content"], "Done")
        self.assertEqual(Question.objects.get().status, "answered")
        requested = self.events("question.requested").get().payload["questions"]
        self.assertEqual([item["multiSelect"] for item in requested], [False, True])
        resolved = self.events("question.resolved").get().payload
        self.assertEqual(resolved["answers"], [["staging"], ["lint", "tests"]])
        # It is not an approval, nor another tool in the timeline.
        self.assertFalse(self.events("approval.requested").exists())
        self.assertFalse(self.events("activity.reported").exists())
        statuses = [item.payload["status"] for item in self.events("session.status_changed")]
        self.assertEqual(
            statuses, ["running", "waiting_for_approval", "running", "waiting_for_input"]
        )

    def test_a_message_answers_the_question(self):
        async def then(_asked):
            await sync_to_async(send_instruction)(
                **self.scope, instruction="Whatever is faster", command_id=uuid.uuid4()
            )

        self.ask(then)

        self.assertEqual(
            self.results[0].updated_input,
            {**ASKED, "answers": {}, "response": "Whatever is faster"},
        )
        messages = self.events("message.created").filter(payload__role="user")
        self.assertEqual(
            [item.payload["content"] for item in messages], ["go", "Whatever is faster"]
        )
        self.assertEqual(Question.objects.get().status, "answered")

    def test_the_agent_continues_when_the_question_is_skipped(self):
        self.ask(self.resolve(resolution="skipped"))

        self.assertEqual(self.results[0].behavior, "deny")
        self.assertIn("best judgement", self.results[0].message)
        self.assertEqual(self.last_reply()["content"], "Done")
        self.assertEqual(Question.objects.get().status, "skipped")

    def test_stopping_cancels_the_question(self):
        async def then(_asked):
            await self.provider.stop()

        self.ask(then)

        self.assertEqual(self.results[0].behavior, "deny")
        self.assertEqual(self.provider.pending_answers, {})
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(Question.objects.get().status, "cancelled")

    def test_a_message_is_not_an_answer_while_the_agent_is_being_stopped(self):
        async def then(asked):
            self.provider.stopping = True
            with self.assertRaises(ValidationError):
                await sync_to_async(send_instruction)(
                    **self.scope, instruction="Use main", command_id=uuid.uuid4()
                )
            await asked.arefresh_from_db()
            self.assertEqual(asked.status, "pending")
            await self.provider.stop()

        self.ask(then)

        self.assertFalse(
            self.events("message.created").filter(payload__content="Use main").exists()
        )

    def test_an_incomplete_answer_leaves_the_question_pending(self):
        async def then(asked):
            with self.assertRaises(ValidationError):
                await self.resolve(resolution="answered", answers=[["develop"]])(asked)
            await asked.arefresh_from_db()
            self.assertEqual(asked.status, "pending")
            await self.resolve(resolution="skipped")(asked)

        self.ask(then)


class CodexQuestionTests(QuestionTestCase):
    provider_name = "Codex"

    def ask(self, then, instruction="ask a question"):
        provider = CodexAppServerProvider(*self.arguments, executable=MOCK_CODEX)
        self.run_until_asked(provider, instruction, then)

    def answers(self):
        return json.loads(self.last_reply()["content"].removeprefix("Answers: "))

    def test_answers_by_the_id_of_each_question_and_does_not_store_secrets(self):
        self.ask(self.resolve(resolution="answered", answers=[["main"], ["hidden-value"]]))

        self.assertEqual(
            self.answers(),
            {"base": {"answers": ["main"]}, "token": {"answers": ["user_note: hidden-value"]}},
        )
        resolved = self.events("question.resolved").get().payload
        self.assertEqual(resolved["answers"], [["main"], []])

    def test_a_message_answers_every_question(self):
        async def then(_asked):
            await sync_to_async(send_instruction)(
                **self.scope, instruction="You choose", command_id=uuid.uuid4()
            )

        self.ask(then, "ask a question without secrets")

        self.assertEqual(self.answers(), {"base": {"answers": ["user_note: You choose"]}})

    def test_a_message_does_not_answer_a_secret_question(self):
        async def then(asked):
            with self.assertRaises(ValidationError):
                await sync_to_async(send_instruction)(
                    **self.scope, instruction="hidden-value", command_id=uuid.uuid4()
                )
            await asked.arefresh_from_db()
            self.assertEqual(asked.status, "pending")
            await self.resolve(resolution="skipped")(asked)

        self.ask(then)

        self.assertFalse(Event.objects.filter(payload__icontains="hidden-value").exists())

    def test_skipping_sends_no_answers(self):
        self.ask(self.resolve(resolution="skipped"))

        self.assertEqual(self.answers(), {})
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)


class StoredQuestionTests(QuestionTestCase):
    def setUp(self):
        super().setUp()
        provider = ClaudeCodeProvider(*self.arguments)
        event = provider._question_requested(uuid.uuid4(), [question("Which base?")])
        async_to_sync(provider._events)(event, provider._status("waiting_for_approval"))
        self.question = Question.objects.get()

    def post(self, body, project=None):
        csrf = self.client.get("/api/v1/csrf/").json()["csrfToken"]
        project = project or self.project
        return self.client.post(
            f"/api/v1/projects/{project.id}/questions/{self.question.id}/resolve/",
            {"commandId": str(uuid.uuid4()), **body},
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
            HTTP_ORIGIN="http://127.0.0.1:5173",
        )

    def test_bootstrap_includes_pending_questions(self):
        path = f"/api/v1/projects/{self.project.id}/bootstrap/"

        [asked] = self.client.get(path).json()["questions"]
        self.assertEqual(asked["id"], str(self.question.id))
        self.assertEqual(asked["questions"][0]["question"], "Which base?")

        recover_interrupted_sessions()
        self.assertEqual(self.client.get(path).json()["questions"], [])

    def test_a_backend_restart_cancels_the_question(self):
        recover_interrupted_sessions()

        self.question.refresh_from_db()
        self.assertEqual(self.question.status, "cancelled")
        self.question.full_clean()

    def test_the_api_answers_only_questions_of_the_project(self):
        other, *_ = create_domain("Beta")
        received = []

        class Provider:
            async def resolve_question(self, question_id, reply):
                received.append((question_id, reply))

        class Supervisor:
            def get(self, _session_id):
                return Provider()

            def submit(self, _provider, coroutine):
                async def run():
                    await coroutine

                async_to_sync(run)()

        body = {"resolution": "answered", "answers": [["develop"]]}
        with patch("agents.runtime.service.supervisor", Supervisor()):
            self.assertEqual(self.post(body, project=other).status_code, 404)
            self.assertEqual(self.post({"resolution": "answered"}).status_code, 422)
            self.assertEqual(self.post(body).status_code, 202)
            self.assertEqual(self.post(body).status_code, 404)

        self.assertEqual(received, [(self.question.id, QuestionReply(answers=[["develop"]]))])

    def test_without_its_process_the_question_stays_pending(self):
        response = self.post({"resolution": "skipped"})

        self.assertEqual(response.status_code, 422)
        self.question.refresh_from_db()
        self.assertEqual(self.question.status, "pending")

    def test_deleting_an_agent_deletes_its_questions(self):
        Session.objects.filter(id=self.session.id).update(
            status=RuntimeStatus.FAILED, ended_at=timezone.now()
        )

        delete_agent(project_id=self.project.id, agent_id=self.agent.id)

        self.assertFalse(Question.objects.exists())
