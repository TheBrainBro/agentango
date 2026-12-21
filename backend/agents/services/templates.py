"""Templates: groups of agents and relationships that the user can create at once.

The first ones come with Agentango, and the user saves others from the canvas."""

from django.core.exceptions import ValidationError

from agents.models import CoordinationKind, Relationship, Template

MAX_AGENTS = 12

_REVIEW = (
    "Review the work: that it does what was asked, that it is correct and that it is tested. Do "
    "not change the code yourself."
)


def _agent(key, name, x, y, **fields):
    return {"key": key, "name": name, "x": x, "y": y, **fields}


def _arrow(source, target, kind, instructions, max_rounds=None):
    return {
        "source": source,
        "target": target,
        "kind": kind,
        "instructions": instructions,
        "maxRounds": max_rounds,
    }


# The positions are the ones of the canvas, where a card is 248 by 144.
BUILT_IN = (
    {
        "id": "implement-review",
        "name": "Implement and review",
        "description": "One agent implements and another one reviews, until the work is right.",
        "agents": [_agent("dev", "Developer", 0, 0), _agent("review", "Reviewer", 460, 0)],
        "relationships": [_arrow("dev", "review", "review", _REVIEW, 3)],
    },
    {
        "id": "implement-review-summarize",
        "name": "Implement, review and summarize",
        "description": "When the reviewer says that the work is right, a third agent explains "
        "what changed.",
        "agents": [
            _agent("dev", "Developer", 0, 0),
            _agent("review", "Reviewer", 460, 0),
            _agent("summary", "Summarizer", 920, 0),
        ],
        "relationships": [
            _arrow("dev", "review", "review", _REVIEW, 3),
            _arrow(
                "review",
                "summary",
                "handoff",
                "Summarize the changes for the user in a few plain sentences: what changed, why, "
                "and how to check it. Do not change the code.",
            ),
        ],
    },
    {
        "id": "chain",
        "name": "Chain that starts again",
        "description": "Each agent continues the work of the one before, and the last one sends "
        "it back to the first while something fails.",
        "agents": [
            _agent("backend", "Backend", 0, 0),
            _agent("frontend", "Frontend", 420, 0),
            _agent("tester", "Tester", 840, 0),
        ],
        "relationships": [
            _arrow(
                "backend",
                "frontend",
                "handoff",
                "Continue from the branch of the backend, and do the part of the frontend.",
            ),
            _arrow(
                "frontend",
                "tester",
                "handoff",
                "Test all of the work from the branch of the frontend. Do not fix it yourself: "
                "say what fails and how to see it.",
            ),
            _arrow("tester", "backend", "handoff", "Fix what the tests found.", 3),
        ],
    },
    {
        "id": "parallel-review",
        "name": "Two in parallel, each with a reviewer",
        "description": "Two agents work at the same time, and each one has its own reviewer.",
        "agents": [
            _agent("dev-1", "Developer A", 0, 0),
            _agent("review-1", "Reviewer A", 460, 0),
            _agent("dev-2", "Developer B", 0, 240),
            _agent("review-2", "Reviewer B", 460, 240),
        ],
        "relationships": [
            _arrow("dev-1", "review-1", "review", _REVIEW, 3),
            _arrow("dev-2", "review-2", "review", _REVIEW, 3),
        ],
    },
)


def list_templates():
    """The ones of Agentango first, and then the ones of the user."""
    saved = [
        {
            "id": str(template.id),
            "name": template.name,
            "description": template.description,
            "agents": template.agents,
            "relationships": template.relationships,
            "builtIn": False,
        }
        for template in Template.objects.all()
    ]
    return [*({**template, "builtIn": True} for template in BUILT_IN), *saved]


def save_template(*, name, description, agents, relationships):
    check_group(agents, relationships)
    if name.lower() in {template["name"].lower() for template in BUILT_IN}:
        raise ValidationError({"name": "A template of Agentango already has this name."})
    if Template.objects.filter(name__iexact=name).exists():
        raise ValidationError({"name": "Another template already has this name."})
    template = Template(
        name=name, description=description, agents=agents, relationships=relationships
    )
    template.full_clean()
    template.save(force_insert=True)
    return next(saved for saved in list_templates() if saved["id"] == str(template.id))


def check_group(agents, relationships):
    """Reject a group that could not be created: the relationships are checked again then."""
    if not 1 <= len(agents) <= MAX_AGENTS:
        raise ValidationError({"agents": f"Choose from 1 to {MAX_AGENTS} agents."})
    keys = [agent["key"] for agent in agents]
    if len(set(keys)) != len(keys):
        raise ValidationError({"agents": "Each agent needs a key of its own."})
    names = [agent["name"].lower() for agent in agents]
    if len(set(names)) != len(names):
        raise ValidationError({"agents": "Each agent needs a name of its own."})
    arrows = set()
    for relationship in relationships:
        source, target, kind = (relationship[field] for field in ("source", "target", "kind"))
        if source not in keys or target not in keys or source == target:
            raise ValidationError({"relationships": "Each one connects two agents of the group."})
        if (source, target, kind) in arrows:
            raise ValidationError({"relationships": "A relationship is repeated."})
        arrows.add((source, target, kind))
        rounds = relationship.get("maxRounds")
        if rounds is not None and (
            kind == CoordinationKind.MESSAGE or not 1 <= rounds <= Relationship.MAX_ROUNDS
        ):
            raise ValidationError({"relationships": "A cycle has a number of rounds not allowed."})
