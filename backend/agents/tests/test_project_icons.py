from pathlib import Path
from tempfile import TemporaryDirectory

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings

from agents.models import Project, ProjectIconSource, Repository
from agents.services.project_icons import (
    MAX_ICON_BYTES,
    detect_icon,
    find_icon,
    icon_rank,
)
from agents.services.project_lifecycle import delete_project

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
OTHER_PNG = b"\x89PNG\r\n\x1a\n" + b"\x01" * 32
SVG = b'<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'
ICO = b"\x00\x00\x01\x00" + b"\x00" * 32


def write(root, relative, content):
    path = Path(root) / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


class IconFolderMixin:
    def create_project(self):
        self.project = Project.objects.create(name="Alpha", slug="alpha")
        Repository.objects.create(project=self.project, name="alpha", local_path=str(self.code))

    def use_folders(self):
        icons = TemporaryDirectory()
        code = TemporaryDirectory()
        self.addCleanup(icons.cleanup)
        self.addCleanup(code.cleanup)
        self.icons = Path(icons.name)
        self.code = Path(code.name).resolve()
        self.enterContext(override_settings(AGENTANGO_PROJECT_ICONS_DIR=icons.name))

    def stored(self, project):
        return (self.icons / str(project.id)).read_bytes()


class FindIconTests(IconFolderMixin, TestCase):
    def setUp(self):
        self.use_folders()

    def test_prefers_a_square_icon_to_a_favicon_or_a_logo(self):
        write(self.code, "public/favicon.ico", ICO)
        write(self.code, "public/logo.png", PNG)
        write(self.code, "frontend/public/apple-touch-icon.png", OTHER_PNG)

        path, content, media_type = find_icon(self.code)

        self.assertEqual(path.name, "apple-touch-icon.png")
        self.assertEqual((content, media_type), (OTHER_PNG, "image/png"))

    def test_prefers_the_plain_logo_mark_to_its_variants(self):
        write(self.code, "config/static/branding/brand-logo-mark-white.svg", SVG)
        write(self.code, "config/static/branding/email/brand-logo-mark.png", PNG)
        write(self.code, "config/static/branding/brand-logo-mark.svg", SVG)

        path, _content, media_type = find_icon(self.code)

        self.assertEqual(
            path.relative_to(self.code).as_posix(), "config/static/branding/brand-logo-mark.svg"
        )
        self.assertEqual(media_type, "image/svg+xml")

    def test_skips_dependencies_user_files_and_hidden_folders(self):
        write(self.code, "node_modules/pkg/apple-touch-icon.png", PNG)
        write(self.code, "media/uploads/logo.png", PNG)
        write(self.code, ".venv/icon.png", PNG)
        write(self.code, "tests/fixtures/icon.png", PNG)

        self.assertIsNone(find_icon(self.code))

    def test_skips_large_files_and_files_that_are_not_images(self):
        write(self.code, "public/apple-touch-icon.png", b"not an image")
        write(self.code, "public/icon.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * MAX_ICON_BYTES)
        write(self.code, "public/favicon.ico", ICO)

        path, _content, media_type = find_icon(self.code)

        self.assertEqual((path.name, media_type), ("favicon.ico", "image/x-icon"))

    def test_only_image_names_that_look_like_an_icon_count(self):
        self.assertIsNone(icon_rank("screenshot.png"))
        self.assertIsNone(icon_rank("logo_colors.py"))
        self.assertLess(icon_rank("favicon.svg"), icon_rank("favicon.ico"))
        self.assertLess(icon_rank("post_pixel_logo.svg"), icon_rank("post_pixel_logo_white.svg"))


class DetectIconTests(IconFolderMixin, TestCase):
    def setUp(self):
        self.use_folders()
        self.create_project()

    def test_keeps_a_copy_of_the_icon_found_in_the_folder(self):
        source = write(self.code, "public/favicon.svg", SVG)

        self.assertTrue(detect_icon(self.project.id))
        source.unlink()

        self.project.refresh_from_db()
        self.assertEqual(self.project.icon_source, ProjectIconSource.DETECTED)
        self.assertEqual(self.project.icon_media_type, "image/svg+xml")
        self.assertEqual(self.stored(self.project), SVG)

    def test_a_folder_without_an_icon_is_not_looked_at_again(self):
        self.assertFalse(detect_icon(self.project.id))

        self.project.refresh_from_db()
        self.assertEqual(self.project.icon_source, ProjectIconSource.NONE)
        self.assertEqual(self.project.icon_media_type, "")

    def test_never_replaces_an_uploaded_icon_unless_asked(self):
        Project.objects.filter(id=self.project.id).update(
            icon_source=ProjectIconSource.UPLOADED, icon_media_type="image/png"
        )
        write(self.icons, str(self.project.id), OTHER_PNG)
        write(self.code, "public/favicon.ico", ICO)

        self.assertFalse(detect_icon(self.project.id))
        self.assertEqual(self.stored(self.project), OTHER_PNG)

        self.assertTrue(detect_icon(self.project.id, replace_upload=True))
        self.assertEqual(self.stored(self.project), ICO)

    def test_deleting_the_project_deletes_its_icon(self):
        write(self.code, "public/favicon.ico", ICO)
        detect_icon(self.project.id)

        with self.captureOnCommitCallbacks(execute=True):
            delete_project(project_id=self.project.id)

        self.assertFalse((self.icons / str(self.project.id)).exists())


class ProjectIconApiTests(IconFolderMixin, TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.use_folders()
        self.client = Client(enforce_csrf_checks=True)
        self.create_project()
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]
        self.url = f"/api/v1/projects/{self.project.id}/icon/"

    def call(self, method, url, **kwargs):
        return getattr(self.client, method)(
            url, HTTP_ORIGIN=self.origin, HTTP_X_CSRFTOKEN=self.csrf, **kwargs
        )

    def listed(self):
        response = self.client.get("/api/v1/projects/", HTTP_ORIGIN=self.origin)
        self.assertEqual(response.status_code, 200, response.content)
        return next(
            item for item in response.json()["results"] if item["id"] == str(self.project.id)
        )

    def test_listing_the_projects_finds_their_icons_the_first_time(self):
        write(self.code, "public/favicon.png", PNG)

        listed = self.listed()

        self.assertIsNotNone(listed["iconUpdatedAt"])
        served = self.client.get(self.url, HTTP_ORIGIN=self.origin)
        self.assertEqual(served.status_code, 200)
        self.assertEqual(served["Content-Type"], "image/png")
        self.assertEqual(served["X-Content-Type-Options"], "nosniff")
        self.assertIn("sandbox", served["Content-Security-Policy"])
        self.assertEqual(b"".join(served.streaming_content), PNG)

    def test_a_project_without_an_icon_has_none(self):
        self.assertIsNone(self.listed()["iconUpdatedAt"])
        self.assertEqual(self.client.get(self.url, HTTP_ORIGIN=self.origin).status_code, 404)

    def test_upload_replace_and_remove_the_icon(self):
        upload = SimpleUploadedFile("mine.svg", SVG, content_type="image/svg+xml")

        response = self.put_multipart(upload)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNotNone(response.json()["iconUpdatedAt"])
        self.assertEqual(self.stored(self.project), SVG)

        write(self.code, "public/favicon.ico", ICO)
        self.listed()
        self.assertEqual(self.stored(self.project), SVG)

        response = self.call("post", f"{self.url}detect/")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored(self.project), ICO)

        with self.captureOnCommitCallbacks(execute=True):
            response = self.call("delete", self.url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["iconUpdatedAt"])
        self.assertFalse((self.icons / str(self.project.id)).exists())
        self.assertIsNone(self.listed()["iconUpdatedAt"])

    def test_rejects_files_that_are_not_images(self):
        response = self.put_multipart(SimpleUploadedFile("notes.txt", b"hello"))

        self.assertEqual(response.status_code, 422)
        self.assertIn("icon", response.json()["error"]["fields"])

    def test_detecting_again_says_when_there_is_nothing(self):
        response = self.call("post", f"{self.url}detect/")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], "icon_not_found")

    def test_changing_the_folder_looks_for_the_icon_again(self):
        write(self.code, "public/favicon.png", PNG)
        self.listed()
        other = TemporaryDirectory()
        self.addCleanup(other.cleanup)
        write(other.name, "public/favicon.ico", ICO)

        response = self.call(
            "patch",
            f"/api/v1/projects/{self.project.id}/",
            data={"localPath": other.name},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored(self.project), ICO)

    def test_a_project_that_gets_its_first_folder_looks_for_its_icon(self):
        Repository.objects.filter(project=self.project).delete()
        self.assertIsNone(self.listed()["iconUpdatedAt"])
        write(self.code, "public/favicon.png", PNG)

        response = self.call(
            "post",
            f"/api/v1/projects/{self.project.id}/repositories/",
            data={"name": "alpha", "localPath": str(self.code)},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertIsNotNone(self.listed()["iconUpdatedAt"])

    def put_multipart(self, upload):
        # The test client only encodes multipart bodies for POST.
        boundary = "BoUnDaRy"
        body = (
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="icon"; '
                f'filename="{upload.name}"\r\nContent-Type: application/octet-stream\r\n\r\n'
            ).encode()
            + upload.read()
            + f"\r\n--{boundary}--\r\n".encode()
        )
        return self.call(
            "put", self.url, data=body, content_type=f"multipart/form-data; boundary={boundary}"
        )
