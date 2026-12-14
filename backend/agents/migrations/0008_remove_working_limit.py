from django.db import migrations, models


def begin_queued_sessions(apps, schema_editor):
    """Leave a queued session as one that was starting, which the next run of the backend closes.

    Nothing runs it any more, and `runtime/recovery.py` says so in its conversation."""
    sessions = apps.get_model("agents", "Session").objects.filter(status="queued")
    sessions.update(status="starting")


class Migration(migrations.Migration):
    dependencies = [("agents", "0007_working_limit")]

    operations = [
        migrations.RunPython(begin_queued_sessions, migrations.RunPython.noop),
        migrations.DeleteModel(name="RuntimeSettings"),
        migrations.AlterField(
            model_name="session",
            name="status",
            field=models.CharField(
                choices=[
                    ("starting", "Starting"),
                    ("running", "Running"),
                    ("waiting_for_input", "Waiting for input"),
                    ("waiting_for_approval", "Waiting for approval"),
                    ("cancelling", "Cancelling"),
                    ("cancelled", "Cancelled"),
                    ("completed", "Completed"),
                    ("failed", "Failed"),
                    ("disconnected", "Disconnected"),
                ],
                default="starting",
                max_length=32,
            ),
        ),
    ]
