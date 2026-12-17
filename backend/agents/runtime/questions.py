"""How the questions of an agent are described in events, the same way for every provider."""

from dataclasses import dataclass, field

from django.core.exceptions import ValidationError

SKIPPED_MESSAGE = "The user skipped the questions. Continue with your best judgement."


@dataclass(frozen=True)
class QuestionReply:
    """What the user answered. `answers` has a list for each question, in the same order.

    `response` is a message that answers all of them at once. Without any of both, the user skipped
    the questions."""

    answers: list[list[str]] = field(default_factory=list)
    response: str = ""

    @property
    def skipped(self):
        return not self.answers and not self.response


def question(text, *, header="", options=None, multi_select=False, allow_other=True, secret=False):
    options = [
        {
            "label": str(option.get("label") or ""),
            "description": str(option.get("description") or ""),
        }
        for option in options or []
    ]
    return {
        "question": str(text or ""),
        "header": str(header or ""),
        "options": options,
        "multiSelect": bool(multi_select),
        # Without options, writing is the only way to answer.
        "allowOther": bool(allow_other) or not options,
        "isSecret": bool(secret),
    }


def check_answers(questions, answers):
    """Return the answers without surrounding spaces, or raise ValidationError."""
    if len(answers) != len(questions):
        raise ValidationError({"answers": "Answer every question."})
    checked = []
    for item, values in zip(questions, answers, strict=True):
        values = [value.strip() for value in values if value.strip()]
        if not values:
            raise ValidationError({"answers": "Answer every question."})
        if len(values) > 1 and not item["multiSelect"]:
            raise ValidationError({"answers": "This question takes only one answer."})
        labels = {option["label"].strip() for option in item["options"]}
        if not item["allowOther"] and not labels.issuperset(values):
            raise ValidationError({"answers": "Choose one of the options."})
        checked.append(values)
    return checked


def recorded_answers(questions, answers):
    """The answers that events keep. A secret one only goes to the provider."""
    return [
        [] if item["isSecret"] else values for item, values in zip(questions, answers, strict=True)
    ]
