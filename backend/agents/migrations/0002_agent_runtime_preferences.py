from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("agents", "0001_initial")]

    operations = [
        migrations.AddField(
            model_name="agent",
            name="approval_mode",
            field=models.CharField(
                choices=[("ask", "Ask"), ("auto_review", "Auto review")],
                default="ask",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="agent",
            name="model",
            field=models.CharField(blank=True, max_length=100),
        ),
        migrations.AddField(
            model_name="agent",
            name="reasoning_effort",
            field=models.CharField(blank=True, max_length=32),
        ),
    ]
