"""What the GitHub events of an agent change. They belong to the project, not to a conversation."""

from django.core.exceptions import ValidationError

from agents.models import PullRequestStatus


def _pull_request_changed(event, payload):
    status = PullRequestStatus.objects.select_for_update().filter(agent=event.agent).first()
    if status is None:
        status = PullRequestStatus(project=event.project, agent=event.agent)
    elif status.number != payload["number"]:
        # Another pull request: its checks are not known yet.
        status.checks_state = "none"
    status.repository_id = payload["repositoryId"]
    status.number = payload["number"]
    status.title = payload["title"]
    status.url = payload["url"]
    status.state = payload["state"]
    status.draft = payload["draft"]
    status.head_sha = payload["headSha"]
    status.updated_at = event.occurred_at
    status.full_clean()
    status.save()


def _checks_changed(event, payload):
    status = PullRequestStatus.objects.select_for_update().filter(agent=event.agent).first()
    if status is None or status.number != payload["number"]:
        raise ValidationError({"number": "Agentango has not seen this pull request."})
    status.head_sha = payload["headSha"]
    status.checks_state = payload["state"]
    status.updated_at = event.occurred_at
    status.full_clean()
    status.save(update_fields=["head_sha", "checks_state", "updated_at"])


GITHUB_EVENTS = {
    "github.pull_request.changed": _pull_request_changed,
    "github.checks.changed": _checks_changed,
}


def apply_github_event(event):
    GITHUB_EVENTS[event.type](event, event.payload)
