import base64
import json
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from agents.models import (
    Agent,
    Attachment,
    Event,
    Message,
    Project,
    Question,
    Repository,
    RuntimeStatus,
    Session,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.services import EventInput, append_events
from agents.services.agent_lifecycle import delete_agent
from agents.services.attachments import MAX_ATTACHMENT_BYTES, SentAttachment, save_attachments
from agents.services.attachments import Upload as AttachmentUpload
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session
from .test_claude_code import FakeClaudeClient

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32


def image(name="screen.png", content=PNG, content_type="image/png"):
    return SimpleUploadedFile(name, content, content_type=content_type)


class ClientWithImages(FakeClaudeClient):
    """Keeps the content blocks, and replies to their text like to any other prompt."""

    def __init__(self, options=None):
        super().__init__(options)
        self.contents = []

    async def query(self, messages):
        async def as_text():
            async for message in messages:
                content = message["message"]["content"]
                self.contents.append(content)
                text = [block["text"] for block in content if block["type"] == "text"]
                yield {**message, "message": {**message["message"], "content": "".join(text)}}

        await super().query(as_text())


class AttachmentFolderMixin:
    def use_attachment_folder(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.enterContext(override_settings(AGENTANGO_ATTACHMENTS_DIR=folder.name))

    def files(self):
        return sorted(path.name for path in self.folder.rglob("*") if path.is_file())


class AttachmentApiTests(AttachmentFolderMixin, TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.use_attachment_folder()
        self.client = Client(enforce_csrf_checks=True)
        self.project, self.repository, self.agent, self.session = create_domain()
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]

    def send(self, instruction, *files, session=None):
        session = session or self.session
        return self.client.post(
            f"/api/v1/projects/{self.project.id}/sessions/{session.id}/instructions/",
            data={"instruction": instruction, "commandId": str(uuid.uuid4()), "attachments": files},
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_a_message_keeps_its_images_and_says_which_they_are(self):
        response = self.send("Look at this", image(), image("photo.jpg", JPEG, "image/jpeg"))

        self.assertEqual(response.status_code, 202, response.content)
        message = Event.objects.get(session=self.session, type="message.created")
        attachments = message.payload["attachments"]
        self.assertEqual(
            [(item["name"], item["mediaType"], item["size"]) for item in attachments],
            [("screen.png", "image/png", len(PNG)), ("photo.jpg", "image/jpeg", len(JPEG))],
        )
        self.assertEqual(message.payload["content"], "Look at this")
        saved = Attachment.objects.get(id=attachments[0]["id"])
        self.assertEqual(saved.agent_id, self.agent.id)

        served = self.client.get(
            f"/api/v1/projects/{self.project.id}/attachments/{saved.id}/", HTTP_ORIGIN=self.origin
        )
        self.assertEqual(served.status_code, 200)
        self.assertEqual(served["Content-Type"], "image/png")
        self.assertEqual(served["X-Content-Type-Options"], "nosniff")
        self.assertEqual(b"".join(served.streaming_content), PNG)

    def test_a_message_without_images_has_no_attachments(self):
        response = self.send("Only text")

        self.assertEqual(response.status_code, 202)
        message = Event.objects.get(session=self.session, type="message.created")
        self.assertNotIn("attachments", message.payload)

    def test_starting_a_task_takes_images_too(self):
        end_session(self.session)

        response = self.client.post(
            f"/api/v1/projects/{self.project.id}/sessions/",
            data={
                "agentId": str(self.agent.id),
                "instruction": "Start here",
                "commandId": str(uuid.uuid4()),
                "attachments": [image()],
            },
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 201, response.content)
        message = Event.objects.get(session_id=response.json()["id"], type="message.created")
        self.assertEqual(message.payload["attachments"][0]["name"], "screen.png")

    def test_a_message_can_be_only_images(self):
        response = self.send("", image())

        self.assertEqual(response.status_code, 202, response.content)
        message = Message.objects.get(session=self.session, role="user")
        self.assertEqual(message.content, "")
        self.assertEqual(message.event.payload["attachments"][0]["name"], "screen.png")

    def test_starting_a_task_can_be_only_images(self):
        end_session(self.session)

        response = self.start("", image())

        self.assertEqual(response.status_code, 201, response.content)
        message = Event.objects.get(session_id=response.json()["id"], type="message.created")
        self.assertEqual(message.payload["content"], "")
        self.assertEqual(len(message.payload["attachments"]), 1)

    @patch("agents.api.views.resume_session")
    def test_resuming_can_be_only_images(self, resume_session):
        resume_session.return_value = self.session

        response = self.resume("", image())

        self.assertEqual(response.status_code, 202, response.content)
        sent = resume_session.call_args.kwargs
        self.assertEqual(sent["instruction"], "")
        self.assertEqual([attachment.name for attachment in sent["attachments"]], ["screen.png"])

    def test_a_message_needs_text_or_images(self):
        end_session(self.session)
        for name, request in (("send", self.send), ("start", self.start), ("resume", self.resume)):
            with self.subTest(name):
                response = request("  ")

                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(
                    response.json()["error"]["fields"]["instruction"],
                    ["Write a message or attach an image."],
                )
        self.assertFalse(Event.objects.filter(type="message.created").exists())

    def start(self, instruction, *files):
        return self.post(
            "sessions/", {"agentId": str(self.agent.id), "instruction": instruction}, files
        )

    def resume(self, instruction, *files):
        return self.post(f"sessions/{self.session.id}/resume/", {"instruction": instruction}, files)

    def post(self, path, data, files):
        return self.client.post(
            f"/api/v1/projects/{self.project.id}/{path}",
            data={**data, "commandId": str(uuid.uuid4()), "attachments": files},
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_rejects_what_cannot_be_sent_and_keeps_nothing(self):
        too_large = b"\x89PNG\r\n\x1a\n" + b"\x00" * MAX_ATTACHMENT_BYTES
        cases = [
            ([image("notes.txt", b"plain text", "image/png")], "notes.txt is not a PNG"),
            ([image("big.png", too_large)], "big.png is larger than 5 MB."),
            ([image() for _ in range(11)], "A message can have up to 10 images."),
        ]
        for files, reason in cases:
            with self.subTest(reason=reason):
                response = self.send("Look", *files)

                self.assertEqual(response.status_code, 422)
                self.assertIn(reason, response.json()["error"]["message"])
        self.assertFalse(Event.objects.filter(type="message.created").exists())
        self.assertFalse(Attachment.objects.exists())
        self.assertEqual(self.files(), [])

    def test_a_command_cannot_have_images(self):
        response = self.send("/compact", image())

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["message"], "A command cannot have images.")
        self.assertFalse(Attachment.objects.exists())

    def test_a_session_that_does_not_accept_the_message_keeps_no_images(self):
        end_session(self.session)

        response = self.send("Look", image())

        self.assertEqual(response.status_code, 422)
        self.assertFalse(Attachment.objects.exists())
        self.assertEqual(self.files(), [])

    def test_an_image_is_only_served_in_its_project(self):
        self.send("Look", image())
        attachment = Attachment.objects.get()
        other, *_ = create_domain("Other")

        response = self.client.get(f"/api/v1/projects/{other.id}/attachments/{attachment.id}/")

        self.assertEqual(response.status_code, 404)

    def test_deleting_the_agent_deletes_its_images(self):
        self.send("Look", image())
        kept, *_ = create_domain("Kept")
        self.send_to_other_project(kept)
        end_session(self.session)

        with self.captureOnCommitCallbacks(execute=True):
            delete_agent(project_id=self.project.id, agent_id=self.agent.id)

        self.assertFalse(Attachment.objects.filter(project=self.project).exists())
        self.assertEqual(len(self.files()), 1)

    def test_deleting_the_project_deletes_its_images(self):
        self.send("Look", image())
        end_session(self.session)

        with self.captureOnCommitCallbacks(execute=True):
            delete_project(project_id=self.project.id)

        self.assertFalse(Attachment.objects.exists())
        self.assertEqual(self.files(), [])

    def send_to_other_project(self, project):
        agent = Agent.objects.get(project=project)
        save_attachments(
            project_id=project.id,
            agent_id=agent.id,
            uploads=[AttachmentUpload(name="other.png", media_type="image/png", content=PNG)],
        )


class AnswerWithImagesTests(AttachmentFolderMixin, TransactionTestCase):
    """A pending question takes the next message as its answer, which is only text."""

    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.use_attachment_folder()
        self.project, self.repository, self.agent, self.session = create_domain()
        Agent.objects.filter(id=self.agent.id).update(provider="Codex")
        Session.objects.filter(id=self.session.id).update(
            provider="Codex", origin="live", status=RuntimeStatus.WAITING_FOR_APPROVAL
        )
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(
                    type="question.requested",
                    occurred_at=timezone.now(),
                    payload={"questionId": str(uuid.uuid4()), "questions": []},
                )
            ],
        )
        self.client = Client()

    @patch("agents.runtime.service.supervisor")
    def test_images_cannot_answer_a_question(self, supervisor):
        supervisor.get.return_value.stopping = False

        response = self.client.post(
            f"/api/v1/projects/{self.project.id}/sessions/{self.session.id}/instructions/",
            data={"instruction": "main", "commandId": str(uuid.uuid4()), "attachments": [image()]},
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("Answer the question", response.json()["error"]["message"])
        self.assertEqual(Question.objects.get().status, "pending")
        self.assertFalse(Attachment.objects.exists())
        self.assertEqual(self.files(), [])


class ProviderAttachmentTests(AttachmentFolderMixin, TransactionTestCase):
    def setUp(self):
        self.use_attachment_folder()
        self.project = Project.objects.create(name="Images", slug="images")
        self.repository = Repository.objects.create(
            project=self.project, name="agentango", local_path=str(Path(__file__).parents[3])
        )

    def session_of(self, provider):
        agent = Agent.objects.create(
            project=self.project, repository=self.repository, name=provider, provider=provider
        )
        session = Session.objects.create(
            project=self.project,
            agent=agent,
            provider=provider,
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
        attachments = save_attachments(
            project_id=self.project.id,
            agent_id=agent.id,
            uploads=[AttachmentUpload(name="screen.png", media_type="image/png", content=PNG)],
        )
        return agent, session, attachments

    def test_claude_code_receives_the_images_before_the_text(self):
        agent, session, attachments = self.session_of("Claude Code")
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", ClientWithImages)
        client.start()
        self.addCleanup(client.stop)
        provider = ClaudeCodeProvider(
            session.id, self.project.id, agent.id, self.repository.local_path
        )

        async_to_sync(provider.start)("What is wrong?", "command-1", attachments=attachments)

        source = {"type": "base64", "media_type": "image/png", "data": base64.b64encode(PNG)}
        source["data"] = source["data"].decode()
        self.assertEqual(
            provider.client.contents[-1],
            [{"type": "image", "source": source}, {"type": "text", "text": "What is wrong?"}],
        )
        self.assert_recorded(session, attachments)

    def test_claude_code_receives_only_the_images_of_a_message_without_text(self):
        agent, session, attachments = self.session_of("Claude Code")
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", ClientWithImages)
        client.start()
        self.addCleanup(client.stop)
        provider = ClaudeCodeProvider(
            session.id, self.project.id, agent.id, self.repository.local_path
        )

        async_to_sync(provider.start)("", "command-1", attachments=attachments)

        self.assertEqual([block["type"] for block in provider.client.contents[-1]], ["image"])
        self.assert_recorded(session, attachments)

    def test_codex_receives_only_the_images_of_a_message_without_text(self):
        agent, session, attachments = self.session_of("Codex")
        provider = CodexAppServerProvider(
            session.id,
            self.project.id,
            agent.id,
            self.repository.local_path,
            executable=str(Path(__file__).with_name("mock_codex_app_server.py")),
        )

        async_to_sync(provider.start)("", "command-1", attachments=attachments)

        reply = Event.objects.get(
            session=session, type="message.created", payload__role="assistant"
        )
        self.assertEqual(
            json.loads(reply.payload["content"]),
            [{"type": "localImage", "path": str(attachments[0].path)}],
        )
        self.assert_recorded(session, attachments)

    def test_codex_receives_the_path_of_each_image(self):
        agent, session, attachments = self.session_of("Codex")
        provider = CodexAppServerProvider(
            session.id,
            self.project.id,
            agent.id,
            self.repository.local_path,
            executable=str(Path(__file__).with_name("mock_codex_app_server.py")),
        )

        async_to_sync(provider.start)("say the input", "command-1", attachments=attachments)

        reply = Event.objects.get(
            session=session, type="message.created", payload__role="assistant"
        )
        self.assertEqual(
            json.loads(reply.payload["content"]),
            [
                {"type": "text", "text": "say the input"},
                {"type": "localImage", "path": str(attachments[0].path)},
            ],
        )
        self.assert_recorded(session, attachments)

    def assert_recorded(self, session, attachments):
        message = Event.objects.get(session=session, type="message.created", payload__role="user")
        self.assertEqual(
            message.payload["attachments"], [attachment.describe() for attachment in attachments]
        )
        self.assertIsInstance(attachments[0], SentAttachment)
        self.assertTrue(attachments[0].path.is_file())
