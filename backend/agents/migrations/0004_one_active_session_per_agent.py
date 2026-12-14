from django.db import migrations, models
from django.utils import timezone

ENDED = ["cancelled", "completed", "failed"]


def close_extra_sessions(apps, schema_editor):
    """Keep the active session that started last, which is the one the interface shows.

    `append_events` uses the current models, so the events are written here."""
    Session = apps.get_model("agents", "Session")
    agents_with_session = set()
    active = Session.objects.exclude(status__in=ENDED).order_by("agent_id", "-started_at", "id")
    for session in list(active):
        if session.agent_id in agents_with_session:
            _close(apps, session)
        agents_with_session.add(session.agent_id)


def _close(apps, session):
    Event = apps.get_model("agents", "Event")
    ProjectEventCursor = apps.get_model("agents", "ProjectEventCursor")
    now = timezone.now()
    cursor, _ = ProjectEventCursor.objects.get_or_create(project_id=session.project_id)
    summary = "Agentango closed this conversation because the agent had a newer one open."
    for event_type, payload in (
        ("activity.reported", {"summary": summary}),
        ("session.status_changed", {"status": "cancelled"}),
    ):
        Event.objects.create(
            project_id=session.project_id,
            agent_id=session.agent_id,
            session_id=session.id,
            session_sequence=session.next_event_sequence,
            project_sequence=cursor.next_sequence,
            type=event_type,
            origin=session.origin,
            occurred_at=now,
            payload=payload,
        )
        session.next_event_sequence += 1
        cursor.next_sequence += 1
    cursor.save()
    session.status = "cancelled"
    session.ended_at = now
    session.last_event_at = now
    session.save()
    for name in ("Approval", "Question"):
        pending = apps.get_model("agents", name).objects.filter(
            session_id=session.id, status="pending"
        )
        pending.update(status="cancelled", resolved_at=now)


class Migration(migrations.Migration):
    dependencies = [("agents", "0003_question")]

    operations = [
        migrations.RunPython(close_extra_sessions, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="session",
            constraint=models.UniqueConstraint(
                condition=models.Q(("status__in", ENDED), _negated=True),
                fields=("agent",),
                name="session_one_active_per_agent",
                violation_error_message=(
                    "This agent already has an open conversation. "
                    "Continue it, or close it before starting another one."
                ),
            ),
        ),
    ]
