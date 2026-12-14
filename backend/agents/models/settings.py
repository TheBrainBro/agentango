from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

DEFAULT_WORKING_AGENTS = 5
MAX_WORKING_AGENTS = 20


class RuntimeSettings(models.Model):
    """One row for the whole application: every project shares the same computer."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    max_working_agents = models.PositiveSmallIntegerField(
        default=DEFAULT_WORKING_AGENTS,
        validators=[MinValueValidator(1), MaxValueValidator(MAX_WORKING_AGENTS)],
    )

    @classmethod
    def current(cls):
        """The saved ones, or the defaults until the user changes something."""
        return cls.objects.filter(id=1).first() or cls()
