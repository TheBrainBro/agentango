"""An agent that waits for all its work: what its relationships bring in one chain starts one turn,
when all of it arrived. See "Waiting for all the work" in docs/coordination.md.

It only reads: `coordination` delivers the work and tells the user when it may not come."""

from dataclasses import dataclass, field

from agents.models import (
    Agent,
    AgentStatus,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    Relationship,
)

WORK = (CoordinationKind.HANDOFF, CoordinationKind.REVIEW)


@dataclass
class Waiting:
    """What an agent has and still waits for, in one chain."""

    agent: object
    chain: object
    # What arrived and was not delivered yet, the oldest first.
    arrived: list = field(default_factory=list)
    # The relationships whose work has not arrived.
    missing: list = field(default_factory=list)
    # The agents whose work arrived and is still under review: it counts when it is right.
    in_review: list = field(default_factory=list)
    # The user said to start with what arrived.
    released: bool = False

    @property
    def complete(self):
        return not self.missing and not self.in_review

    @property
    def ready(self):
        return self.released or self.complete

    def waits_for(self):
        """The agents that it waits for, each one once, in order."""
        names = {}
        for agent in [relationship.source for relationship in self.missing] + self.in_review:
            names.setdefault(agent.id, agent)
        return list(names.values())


def gathers(item):
    """Whether an item waits for the rest of the work of its chain before it starts.

    The work that a cycle sends goes alone: the changes go back to who did the work, and a reviewer
    judges each one."""
    return bool(
        item.recipient_id
        and item.recipient.wait_for_all
        and item.kind in WORK
        and item.requested_by == CoordinationActor.RELATIONSHIP
        and item.chain
        and item.relationship_id
        and not item.relationship.max_rounds
    )


def waiting_of(agent, chain):
    """What an agent has of a chain and what it still waits for."""
    pending = (
        CoordinationItem.objects.for_project(agent.project_id)
        .filter(recipient_id=agent.id, chain=chain, status=CoordinationStatus.PENDING)
        .select_related("sender", "recipient", "relationship")
        .order_by("created_at", "id")
    )
    arrived = [item for item in pending if gathers(item)]
    sources = {item.relationship_id for item in arrived}
    missing = [
        relationship for relationship in expected(agent, chain) if relationship.id not in sources
    ]
    in_review = []
    for item in arrived:
        if item.sender not in in_review and _in_review(item.sender, chain):
            in_review.append(item.sender)
    released = (
        waiting_blockers(agent.id, chain).filter(status=CoordinationStatus.COMPLETED).exists()
    )
    return Waiting(
        agent=agent,
        chain=chain,
        arrived=arrived,
        missing=missing,
        in_review=in_review,
        released=released,
    )


def waiting_blockers(agent_id, chain):
    """What told the user that an agent waits for work that may not come. One that the user
    completed lets the agent start with what arrived, in that chain."""
    return CoordinationItem.objects.filter(
        sender_id=agent_id,
        recipient=None,
        kind=CoordinationKind.BLOCKER,
        requested_by=CoordinationActor.SYSTEM,
        chain=chain,
    )


def is_held(item):
    """Whether an item that is pending waits for more work of its chain, or newer work of its
    relationship replaces it."""
    if not gathers(item):
        return False
    newer = CoordinationItem.objects.filter(
        relationship_id=item.relationship_id,
        recipient_id=item.recipient_id,
        chain=item.chain,
        status=CoordinationStatus.PENDING,
        created_at__gt=item.created_at,
    )
    return newer.exists() or not waiting_of(item.recipient, item.chain).ready


def held_chains(agent):
    """The chains where an agent has work that waits."""
    pending = (
        CoordinationItem.objects.for_project(agent.project_id)
        .filter(recipient_id=agent.id, status=CoordinationStatus.PENDING)
        .exclude(chain=None)
        .select_related("recipient", "relationship")
        .order_by("created_at", "id")
    )
    chains = []
    for item in pending:
        if item.chain not in chains and gathers(item):
            chains.append(item.chain)
    return chains


def expected(agent, chain):
    """The relationships whose work an agent waits for in a chain: the ones that bring it work and
    that the chain can reach, from the agent where it began. A path through the agent itself does
    not count, because that work would need it to start first."""
    start = chain_start(agent.project_id, chain)
    if start is None:
        return []
    relationships = list(
        Relationship.objects.for_project(agent.project_id)
        .filter(kind__in=WORK, paused=False)
        .exclude(source__status=AgentStatus.ARCHIVED)
        .exclude(target__status=AgentStatus.ARCHIVED)
        .select_related("source")
    )
    reached, frontier = {start}, [start]
    while frontier:
        current = frontier.pop()
        if current == agent.id and current != start:
            continue
        for relationship in relationships:
            if relationship.source_id == current and relationship.target_id not in reached:
                reached.add(relationship.target_id)
                frontier.append(relationship.target_id)
    return [
        relationship
        for relationship in relationships
        if relationship.target_id == agent.id
        and not relationship.max_rounds
        and relationship.source_id in reached
    ]


def chain_start(project_id, chain):
    """The agent where a chain began: the one that got the item that began it, or the one that sent
    its first item."""
    items = CoordinationItem.objects.for_project(project_id)
    first = items.filter(id=chain).first()
    if first is not None:
        return first.recipient_id
    first = items.filter(chain=chain).order_by("created_at", "id").first()
    return first.sender_id if first else None


def _in_review(agent, chain):
    """Whether the work of an agent waits for a review cycle of this chain to say it is right."""
    for cycle in Relationship.objects.filter(
        source_id=agent.id, kind=CoordinationKind.REVIEW, max_rounds__isnull=False, paused=False
    ):
        latest = (
            CoordinationItem.objects.filter(relationship=cycle, chain=chain, kind=cycle.kind)
            .order_by("-created_at", "-id")
            .first()
        )
        if latest is not None and latest.status != CoordinationStatus.COMPLETED:
            return True
    return False


def waiting_in(project_id):
    """Every agent of a project that waits for more work, by chain, for the canvas."""
    agents = (
        Agent.objects.for_project(project_id)
        .filter(wait_for_all=True)
        .exclude(status=AgentStatus.ARCHIVED)
    )
    found = []
    for agent in agents:
        for chain in held_chains(agent):
            waiting = waiting_of(agent, chain)
            if waiting.ready:
                continue
            senders = dict.fromkeys(str(item.sender_id) for item in waiting.arrived)
            found.append(
                {
                    "agentId": str(agent.id),
                    "chain": str(chain),
                    "arrivedFrom": list(senders),
                    "waitingFor": [str(other.id) for other in waiting.waits_for()],
                }
            )
    return found
