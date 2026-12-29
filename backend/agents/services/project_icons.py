"""The icon of a project: found in the folder of its code, or uploaded by the user.

The file is copied to `AGENTANGO_PROJECT_ICONS_DIR`, named after the project, so it stays when the
repository changes branch or loses the file. Only the local folder is read: nothing is fetched."""

import logging
import os
import re
import tempfile
from collections import deque
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Project, ProjectIconSource, Repository, RepositoryStatus

from .attachments import image_type

logger = logging.getLogger(__name__)

MAX_ICON_BYTES = 1024 * 1024
# The search stops there, so a huge repository costs the same as a small one.
MAX_DEPTH = 6
MAX_ENTRIES = 20_000
EXTENSIONS = {".svg", ".png", ".ico", ".jpg", ".jpeg", ".webp"}
# Dependencies, builds, caches, user data and test fixtures: their images are not the project's.
SKIPPED_FOLDERS = {
    "__pycache__",
    "archive",
    "bower_components",
    "build",
    "coverage",
    "dist",
    "env",
    "fixtures",
    "media",
    "node_modules",
    "out",
    "site-packages",
    "target",
    "test",
    "tests",
    "tmp",
    "uploads",
    "vendor",
    "venv",
}
# Variants of a logo made for a background or a layout, worse than the plain one.
VARIANT_WORDS = {
    "banner",
    "black",
    "dark",
    "email",
    "full",
    "horizontal",
    "inverted",
    "light",
    "mono",
    "old",
    "text",
    "white",
    "wordmark",
}


def icon_path(project_id):
    return Path(settings.AGENTANGO_PROJECT_ICONS_DIR) / str(project_id)


def icon_type(content):
    """The type of an image that can be an icon, from its first bytes, or None."""
    known = image_type(content)
    if known is not None:
        return known
    if content.startswith(b"\x00\x00\x01\x00"):
        return "image/x-icon"
    head = content[:4096].lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if head.startswith(b"<") and b"<svg" in head:
        return "image/svg+xml"
    return None


def find_icon(folder):
    """The best icon in a folder, as (path, content, media type), or None."""
    candidates = sorted(_candidates(Path(folder)))
    for _rank, _depth, _name, path in candidates:
        try:
            content = path.read_bytes()
        except OSError:
            continue
        media_type = icon_type(content)
        if media_type is not None and len(content) <= MAX_ICON_BYTES:
            return path, content, media_type
    return None


def detect_icon(project_id, *, replace_upload=False):
    """Look for the icon in the folders of a project and keep it. Say whether one was found.

    An uploaded icon stays unless `replace_upload` is set. When nothing is found, the current icon
    stays too: only a project that was never looked at is marked as having none."""
    found = None
    for folder in _folders(project_id):
        found = find_icon(folder)
        if found is not None:
            break
    if found is None:
        Project.objects.filter(id=project_id, icon_source="").update(
            icon_source=ProjectIconSource.NONE, icon_media_type="", icon_updated_at=None
        )
        return False
    _path, content, media_type = found
    excluded = () if replace_upload else (ProjectIconSource.UPLOADED,)
    return _store(project_id, content, media_type, ProjectIconSource.DETECTED, excluded)


def detect_missing_icons(projects):
    """Look for the icon of the projects that were never looked at. Say whether any changed."""
    changed = False
    for project in projects:
        if project.icon_source == "":
            try:
                detect_icon(project.id)
            except OSError:
                logger.warning("Could not keep the icon of project %s", project.id, exc_info=True)
            changed = True
    return changed


def upload_icon(project_id, file):
    """Keep an icon that the user chose. It replaces any other."""
    if file.size > MAX_ICON_BYTES:
        raise _invalid("The icon can have up to 1 MB.")
    content = file.read()
    media_type = icon_type(content)
    if media_type is None:
        raise _invalid("The icon must be a PNG, JPEG, GIF, WebP, ICO or SVG image.")
    _store(project_id, content, media_type, ProjectIconSource.UPLOADED, ())


def remove_icon(project_id):
    """Go back to the initials. The folder is not looked at again until the user asks."""
    with transaction.atomic():
        Project.objects.filter(id=project_id).update(
            icon_source=ProjectIconSource.NONE, icon_media_type="", icon_updated_at=timezone.now()
        )
        delete_project_icon(project_id)


def forget_detected_icon(project):
    """Look again once the folder of a project changed. An uploaded icon stays."""
    if project.icon_source != ProjectIconSource.UPLOADED:
        project.icon_source = ""
        project.save(update_fields=["icon_source"])


def delete_project_icon(project_id):
    """Delete the file once the change that drops it is saved."""
    path = icon_path(project_id)
    transaction.on_commit(lambda: path.unlink(missing_ok=True))


def _store(project_id, content, media_type, source, excluded_sources):
    folder = Path(settings.AGENTANGO_PROJECT_ICONS_DIR)
    folder.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=folder, prefix=".icon-")
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(content)
        # The write lock of the transaction keeps an upload and a detection from crossing.
        with transaction.atomic():
            updated = (
                Project.objects.filter(id=project_id)
                .exclude(icon_source__in=excluded_sources)
                .update(
                    icon_source=source, icon_media_type=media_type, icon_updated_at=timezone.now()
                )
            )
            if updated:
                os.replace(temporary, icon_path(project_id))
    finally:
        Path(temporary).unlink(missing_ok=True)
    return bool(updated)


def _folders(project_id):
    return (
        Repository.objects.for_project(project_id)
        .exclude(status=RepositoryStatus.ARCHIVED)
        .exclude(local_path="")
        .order_by("name", "id")
        .values_list("local_path", flat=True)
    )


def _candidates(root):
    """The files that look like an icon, as (rank, depth, path text, path)."""
    pending = deque([(root, 0)])
    seen = 0
    while pending and seen < MAX_ENTRIES:
        folder, depth = pending.popleft()
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for entry in entries:
            seen += 1
            try:
                if entry.is_dir(follow_symlinks=False):
                    if depth < MAX_DEPTH and _searched(entry.name):
                        pending.append((Path(entry.path), depth + 1))
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                path = Path(entry.path)
                rank = icon_rank(path.name)
                if rank is None or entry.stat(follow_symlinks=False).st_size > MAX_ICON_BYTES:
                    continue
            except OSError:
                continue
            yield rank, depth, str(path.relative_to(root)), path


def _searched(name):
    if name.startswith(".") and name != ".github":
        return False
    return name.lower() not in SKIPPED_FOLDERS


def icon_rank(name):
    """How good a file name is for an icon, lower is better, or None when it is not one."""
    stem, extension = os.path.splitext(name.lower())
    if extension not in EXTENSIONS:
        return None
    words = [word for word in re.split(r"[^a-z0-9]+", stem) if word]
    logo = any(word.startswith("logo") or word.endswith("logo") for word in words)
    if stem.startswith("apple-touch-icon"):
        rank = 0
    elif stem in ("icon", "app-icon", "appicon", "app_icon"):
        rank = 1
    elif logo and any("mark" in word for word in words):
        rank = 2
    elif stem.startswith("favicon") and extension != ".ico":
        rank = 3
    elif logo:
        rank = 4
    elif stem.startswith("favicon"):
        rank = 5
    else:
        return None
    if VARIANT_WORDS.intersection(words):
        rank += 10
    return rank


def _invalid(message):
    return ValidationError({"icon": message})
