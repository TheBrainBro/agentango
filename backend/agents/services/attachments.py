"""The images that the user sends with a message: which ones are accepted, and where they are kept.

The rows say what was sent, and the files are in `AGENTANGO_ATTACHMENTS_DIR`, one folder per
project. They stay while their agent exists."""

import logging
import shutil
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import Attachment

logger = logging.getLogger(__name__)

# The limit of an image for Claude. Codex accepts the same ones.
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
MAX_ATTACHMENTS = 10
# What a whole message can carry, below what a provider accepts in one request.
MAX_TOTAL_BYTES = 20 * 1024 * 1024
MAX_NAME_LENGTH = 255

# The type comes from the first bytes, not from what the browser says.
IMAGE_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
}


@dataclass(frozen=True)
class Upload:
    name: str
    media_type: str
    content: bytes


@dataclass(frozen=True)
class SentAttachment:
    """An attachment as the providers receive it."""

    id: str
    name: str
    media_type: str
    size: int
    path: Path

    @classmethod
    def of(cls, attachment):
        return cls(
            id=str(attachment.id),
            name=attachment.name,
            media_type=attachment.media_type,
            size=attachment.size,
            path=attachment_path(attachment),
        )

    def describe(self):
        """What the message records."""
        return {"id": self.id, "name": self.name, "mediaType": self.media_type, "size": self.size}


def message_summary(content, attachments):
    """What a message says, or how many images it has when it has no text."""
    if content or not attachments:
        return content
    count = len(attachments)
    return "Image" if count == 1 else f"{count} images"


def check_uploads(files):
    """Read the uploaded files, or say why they cannot be sent."""
    if len(files) > MAX_ATTACHMENTS:
        raise _invalid(f"A message can have up to {MAX_ATTACHMENTS} images.")
    uploads = []
    total = 0
    for file in files:
        name = Path(file.name or "image").name[:MAX_NAME_LENGTH] or "image"
        if file.size > MAX_ATTACHMENT_BYTES:
            raise _invalid(f"{name} is larger than {_megabytes(MAX_ATTACHMENT_BYTES)}.")
        content = file.read()
        media_type = image_type(content)
        if media_type is None:
            raise _invalid(f"{name} is not a PNG, JPEG, GIF or WebP image.")
        total += len(content)
        uploads.append(Upload(name=name, media_type=media_type, content=content))
    if total > MAX_TOTAL_BYTES:
        raise _invalid(f"The images of a message can have up to {_megabytes(MAX_TOTAL_BYTES)}.")
    return uploads


def check_instruction(instruction, uploads):
    """A command of the provider only works alone."""
    if uploads and instruction.startswith("/"):
        raise _invalid("A command cannot have images.")


@contextmanager
def received_attachments(files, *, project_id, agent_id, instruction):
    """Check and keep the images of a message. They go if the message is not accepted."""
    uploads = check_uploads(files)
    check_instruction(instruction, uploads)
    attachments = save_attachments(project_id=project_id, agent_id=agent_id, uploads=uploads)
    try:
        yield attachments
    except BaseException:
        discard(attachments)
        raise


def save_attachments(*, project_id, agent_id, uploads):
    """Keep the files and return them as the providers receive them."""
    saved = []
    try:
        for upload in uploads:
            attachment = Attachment.objects.create(
                project_id=project_id,
                agent_id=agent_id,
                name=upload.name,
                media_type=upload.media_type,
                size=len(upload.content),
            )
            path = attachment_path(attachment)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(upload.content)
            saved.append(SentAttachment.of(attachment))
    except BaseException:
        discard(saved)
        raise
    return saved


def discard(attachments):
    """Delete what was saved for a message that was not sent."""
    if not attachments:
        return
    Attachment.objects.filter(id__in=[attachment.id for attachment in attachments]).delete()
    for attachment in attachments:
        attachment.path.unlink(missing_ok=True)


def attachment_path(attachment):
    return (
        Path(settings.AGENTANGO_ATTACHMENTS_DIR)
        / str(attachment.project_id)
        / f"{attachment.id}{IMAGE_TYPES.get(attachment.media_type, '')}"
    )


def image_type(content):
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None


def delete_agent_attachments(*, project_id, agent_id):
    """Delete the attachments of an agent. The files go once the rows are gone for good."""
    attachments = Attachment.objects.for_project(project_id).filter(agent_id=agent_id)
    paths = [attachment_path(attachment) for attachment in attachments]
    attachments.delete()
    transaction.on_commit(lambda: _delete_files(paths))


def delete_project_attachments(*, project_id):
    Attachment.objects.for_project(project_id).delete()
    folder = Path(settings.AGENTANGO_ATTACHMENTS_DIR) / str(project_id)
    transaction.on_commit(lambda: shutil.rmtree(folder, ignore_errors=True))


def _delete_files(paths):
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not delete the attachment %s", path, exc_info=True)


def _megabytes(size):
    return f"{size // (1024 * 1024)} MB"


def _invalid(message):
    return ValidationError({"attachments": message})
