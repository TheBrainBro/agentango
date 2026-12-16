"""The environments of a project, the branches that hold them and the promotions between them.

The user edits the graph in Agentango, or imports it from YAML. Each save is a new version, and
the one before stays, inactive, so what was promoted with it keeps its meaning. See
docs/architecture.md#environments.
"""

import re
from pathlib import Path

import yaml
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Max
from django.utils.text import slugify

from agents.models import (
    Environment,
    EnvironmentGraph,
    EnvironmentTransition,
    Repository,
    RepositoryStatus,
)

FORMAT_VERSION = 1
CONFIG_PATH = Path(".agentango") / "environments.yml"
DOTCLAUDE_PATH = Path(".claude") / "workflow.md"
MAX_FILE_BYTES = 64 * 1024
MAX_ENVIRONMENTS = 20
DEFAULT_NAME = "Delivery"
# Promotions to these branches, and to the default branch of a codebase, always need approval.
ALWAYS_PROTECTED = ("main", "master")

KEY = re.compile(r"^[-a-zA-Z0-9_]+$")
# What `git check-ref-format --branch` rejects, without running Git for each name.
FORBIDDEN_IN_BRANCH = re.compile(r"[\s~^:?*\[\\\x00-\x1f\x7f]|\.\.|@\{|//")
ARROW = re.compile(r"\s*(?:->|→|=>)\s*")

TEMPLATES = (
    {
        "id": "develop-main",
        "label": "Develop and main",
        "description": "Work merges to develop, and develop is promoted to main.",
        "branches": ["develop", "main"],
    },
    {
        "id": "staged",
        "label": "Staging and preproduction",
        "description": "Develop, staging, preproduction and production on main.",
        "branches": ["develop", "staging", "preproduction", "main"],
    },
    {
        "id": "trunk",
        "label": "Trunk-based",
        "description": "One branch: work merges to main, with no promotions.",
        "branches": ["main"],
    },
)


def protected_branches(project_id):
    """The branches whose promotions cannot skip the approval of the user."""
    defaults = (
        Repository.objects.for_project(project_id)
        .exclude(default_branch="")
        .values_list("default_branch", flat=True)
    )
    return sorted(set(ALWAYS_PROTECTED) | set(defaults))


def active_graph(project_id):
    return (
        EnvironmentGraph.objects.for_project(project_id)
        .filter(is_active=True)
        .prefetch_related("environments", "transitions")
        .order_by("-version")
        .first()
    )


def save_graph(project_id, draft):
    """Save the graph as the new active version of the project."""
    cleaned = clean_draft(draft, protected_branches(project_id))
    with transaction.atomic():
        graphs = EnvironmentGraph.objects.for_project(project_id)
        last = graphs.aggregate(last=Max("version"))["last"] or 0
        graphs.filter(is_active=True).update(is_active=False)
        graph = EnvironmentGraph.objects.create(
            project_id=project_id, name=cleaned["name"], version=last + 1, is_active=True
        )
        environments = {}
        for position, item in enumerate(cleaned["environments"]):
            environments[item["key"]] = Environment.objects.create(
                project_id=project_id,
                graph=graph,
                key=item["key"],
                name=item["name"],
                branch=item["branch"],
                position=position,
            )
        for item in cleaned["transitions"]:
            source, target = environments[item["from"]], environments[item["to"]]
            EnvironmentTransition.objects.create(
                project_id=project_id,
                graph=graph,
                source=source,
                target=target,
                name=f"{source.name} to {target.name}",
                requires_approval=item["requiresApproval"],
            )
    return active_graph(project_id)


def graph_draft(graph):
    """A saved graph in the format that the editor and the YAML file use."""
    environments = list(graph.environments.all())
    keys = {environment.id: environment.key for environment in environments}
    positions = {environment.id: environment.position for environment in environments}
    transitions = sorted(
        graph.transitions.all(),
        key=lambda item: (positions[item.source_id], positions[item.target_id]),
    )
    return {
        "name": graph.name,
        "environments": [
            {"key": item.key, "name": item.name, "branch": item.branch} for item in environments
        ],
        "transitions": [
            {
                "from": keys[item.source_id],
                "to": keys[item.target_id],
                "requiresApproval": item.requires_approval,
            }
            for item in transitions
        ],
    }


def graph_yaml(graph):
    """The file to keep in the repository, at .agentango/environments.yml."""
    document = {"version": FORMAT_VERSION, **graph_draft(graph)}
    return yaml.safe_dump(document, sort_keys=False, allow_unicode=True)


def parse_yaml(text, project_id):
    """Read a graph from YAML, without saving it."""
    if len(text.encode()) > MAX_FILE_BYTES:
        raise ValidationError({"yaml": [f"The YAML is larger than {MAX_FILE_BYTES // 1024} KB."]})
    try:
        document = yaml.safe_load(text)
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        where = f" near line {mark.line + 1}" if mark else ""
        raise ValidationError({"yaml": [f"The YAML is not valid{where}."]}) from error
    if not isinstance(document, dict):
        raise ValidationError({"yaml": ["The YAML must have environments and transitions."]})
    version = document.get("version", FORMAT_VERSION)
    if version != FORMAT_VERSION:
        raise ValidationError(
            {"version": [f"Agentango reads version {FORMAT_VERSION} of this file, not {version}."]}
        )
    return clean_draft(document, protected_branches(project_id))


def suggestions(project_id):
    """Graphs to start from: the templates, and what the codebases of the project describe."""
    protected = protected_branches(project_id)
    active = active_graph(project_id)
    saved = graph_draft(active) if active else None
    results = [
        {
            "id": template["id"],
            "source": "template",
            "label": template["label"],
            "description": template["description"],
            "graph": clean_draft(_draft_from_branches(template["branches"]), protected),
            "problem": None,
        }
        for template in TEMPLATES
    ]
    repositories = (
        Repository.objects.for_project(project_id)
        .filter(status=RepositoryStatus.ACTIVE)
        .exclude(local_path="")
        .order_by("name", "id")
    )
    for repository in repositories:
        folder = Path(repository.local_path)
        config = _read(folder / CONFIG_PATH)
        if config is not None:
            results.append(_from_config(repository, config, project_id, saved))
        workflow = _read(folder / DOTCLAUDE_PATH)
        branches = branch_flow(workflow) if workflow is not None else None
        if branches:
            suggestion = {
                "id": f"dotclaude-{repository.id}",
                "source": "dotclaude",
                "label": "dotclaude branch flow",
                "description": (
                    f"{' -> '.join(branches)}, from {DOTCLAUDE_PATH} in {repository.name}."
                ),
                "graph": None,
                "problem": None,
            }
            try:
                suggestion["graph"] = clean_draft(_draft_from_branches(branches), protected)
            except ValidationError as error:
                # Two of its branches get the same name, like main and production.
                suggestion["problem"] = " ".join(error.messages)
            results.append(suggestion)
    return results


def branch_flow(text):
    """The branches of a `Branch flow: develop -> staging -> main` line, as dotclaude writes it."""
    for line in text.splitlines():
        label, separator, rest = line.partition(":")
        if not separator or "branch flow" not in label.lower():
            continue
        # The flow ends with its sentence, or where a note in brackets or after a semicolon
        # begins. A dot inside a branch name has no space after it.
        flow = (
            re.split(r"\.\s|\s\(|;", rest.replace("*", "").replace("`", ""))[0].strip().rstrip(".")
        )
        branches = ARROW.split(flow)
        if len(branches) < 2 or not all(_branch_problem(branch) is None for branch in branches):
            continue
        if len(set(branches)) != len(branches):
            continue
        return branches
    return None


def clean_draft(raw, protected):
    """Check a graph from the editor or from YAML, and return it in its canonical form."""
    if not isinstance(raw, dict):
        raise ValidationError("The graph must have environments and transitions.")
    errors = {}
    name = raw.get("name")
    if name is None or (isinstance(name, str) and not name.strip()):
        name = DEFAULT_NAME
    elif not isinstance(name, str) or len(name.strip()) > 200:
        errors["name"] = ["The name must be a text of up to 200 characters."]
        name = DEFAULT_NAME
    environments = _clean_environments(raw.get("environments"), errors)
    transitions = _clean_transitions(raw.get("transitions"), environments, protected, errors)
    if not errors:
        circle = _circle(environments, transitions)
        if circle:
            errors["transitions"] = [
                f"The transitions go in a circle: {' -> '.join(circle)}. "
                "A promotion always moves forward."
            ]
    if errors:
        raise ValidationError(errors)
    return {"name": name.strip(), "environments": environments, "transitions": transitions}


def _clean_environments(raw, errors):
    if not isinstance(raw, list) or not raw:
        errors["environments"] = ["Add at least one environment."]
        return []
    if len(raw) > MAX_ENVIRONMENTS:
        errors["environments"] = [f"A project can have up to {MAX_ENVIRONMENTS} environments."]
        return []
    cleaned, keys, branches = [], set(), set()
    for index, item in enumerate(raw):
        path = f"environments.{index}"
        if not isinstance(item, dict):
            errors[path] = ["Each environment needs a name and a branch."]
            continue
        name, key = _text(item.get("name")), _text(item.get("key"))
        branch = _text(item.get("branch"))
        if not name and not key:
            errors[f"{path}.name"] = ["Give the environment a name."]
            continue
        name = name or key
        key = key or slugify(name)[:100]
        if not KEY.match(key) or len(key) > 100:
            errors[f"{path}.key"] = [
                f"The key {key or name!r} can only have letters, numbers, - and _."
            ]
        elif key in keys:
            errors[f"{path}.key"] = [f"Two environments have the key {key!r}."]
        if len(name) > 200:
            errors[f"{path}.name"] = ["The name can have up to 200 characters."]
        problem = _branch_problem(branch)
        if problem:
            errors[f"{path}.branch"] = [f"{name}: {problem}"]
        elif branch in branches:
            errors[f"{path}.branch"] = [f"Two environments use the branch {branch}."]
        keys.add(key)
        branches.add(branch)
        cleaned.append({"key": key, "name": name, "branch": branch})
    return cleaned


def _clean_transitions(raw, environments, protected, errors):
    if raw is None:
        return []
    if not isinstance(raw, list):
        errors["transitions"] = ["The transitions must be a list."]
        return []
    branch_of = {item["key"]: item["branch"] for item in environments}
    name_of = {item["key"]: item["name"] for item in environments}
    cleaned, pairs = [], set()
    for index, item in enumerate(raw):
        path = f"transitions.{index}"
        if not isinstance(item, dict):
            errors[path] = ["Each transition needs the environment it starts from and its target."]
            continue
        source, target = _text(item.get("from")), _text(item.get("to"))
        missing = [key for key in (source, target) if key not in branch_of]
        if missing:
            errors[path] = [f"There is no environment with the key {missing[0]!r}."]
            continue
        if source == target:
            errors[path] = [f"{name_of[source]} cannot be promoted to itself."]
            continue
        if (source, target) in pairs:
            errors[path] = [f"{name_of[source]} to {name_of[target]} is there twice."]
            continue
        requires_approval = item.get("requiresApproval", True)
        if not isinstance(requires_approval, bool):
            errors[f"{path}.requiresApproval"] = ["requiresApproval must be true or false."]
            continue
        if not requires_approval and branch_of[target] in protected:
            errors[f"{path}.requiresApproval"] = [
                f"Promotions to {branch_of[target]} always need your approval."
            ]
            continue
        pairs.add((source, target))
        cleaned.append({"from": source, "to": target, "requiresApproval": requires_approval})
    return cleaned


def _circle(environments, transitions):
    """The names of a circle of transitions, or None when there is none."""
    following = {item["key"]: [] for item in environments}
    for item in transitions:
        following[item["from"]].append(item["to"])
    name_of = {item["key"]: item["name"] for item in environments}
    state = {}

    def visit(key, path):
        state[key] = "open"
        for target in following[key]:
            if state.get(target) == "open":
                return [*path[path.index(target) :], target]
            if target not in state:
                found = visit(target, [*path, target])
                if found:
                    return found
        state[key] = "done"
        return None

    for key in following:
        if key not in state:
            found = visit(key, [key])
            if found:
                return [name_of[item] for item in found]
    return None


def _branch_problem(branch):
    if not branch:
        return "Enter its branch."
    if len(branch) > 255:
        return "The branch name is too long."
    if (
        FORBIDDEN_IN_BRANCH.search(branch)
        or branch.startswith(("-", "/", "."))
        or branch.endswith(("/", ".", ".lock"))
        or "/." in branch
        or branch == "@"
    ):
        return f"{branch} is not a valid branch name."
    return None


def _draft_from_branches(branches):
    environments = []
    for branch in branches:
        if branch in ALWAYS_PROTECTED:
            name = "Production"
        else:
            name = branch.replace("/", " ").replace("-", " ").replace("_", " ").strip().title()
        environments.append({"key": slugify(name)[:100], "name": name, "branch": branch})
    return {
        "name": DEFAULT_NAME,
        "environments": environments,
        "transitions": [
            {"from": source["key"], "to": target["key"], "requiresApproval": True}
            for source, target in zip(environments, environments[1:], strict=False)
        ],
    }


def _from_config(repository, text, project_id, saved):
    suggestion = {
        "id": f"repository-{repository.id}",
        "source": "repository",
        "label": "Environments file",
        "description": f"{CONFIG_PATH} in {repository.name}",
        "graph": None,
        "problem": None,
        "matchesSaved": None,
    }
    try:
        suggestion["graph"] = parse_yaml(text, project_id)
    except ValidationError as error:
        suggestion["problem"] = " ".join(error.messages)
    if suggestion["graph"] and saved:
        suggestion["matchesSaved"] = same_graph(suggestion["graph"], saved)
    return suggestion


def same_graph(first, second):
    """Whether two drafts describe the same graph, whatever the order of their transitions."""

    def transitions(draft):
        return sorted(
            (item["from"], item["to"], item["requiresApproval"]) for item in draft["transitions"]
        )

    return (
        first["name"] == second["name"]
        and first["environments"] == second["environments"]
        and transitions(first) == transitions(second)
    )


def _read(path):
    try:
        if not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
            return None
        return path.read_text(errors="replace")
    except OSError:
        return None


def _text(value):
    return value.strip() if isinstance(value, str) else ""
