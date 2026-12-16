from django.db.models import Count, Max, Min, Q, Sum

from agents.models import Event, TurnUsage

from .event_writer import TOKEN_FIELDS

RECENT_TURNS = 100
# Each provider reports a few kinds of limit, so the last of each is among the latest readings.
RATE_LIMIT_READINGS = 500


def usage_summary(project_id, since=None):
    """What the agents of a project used since a moment, and the last limits that were reported.

    Token counts are measured by the provider, the cost is an estimate, and a null is a value that
    no turn reported."""
    turns = TurnUsage.objects.for_project(project_id)
    if since is not None:
        turns = turns.filter(occurred_at__gte=since)
    return {
        "totals": _totals(turns.aggregate(**_sums())),
        "providers": [
            {"provider": row["provider"], **_totals(row)}
            for row in turns.values("provider").annotate(**_sums()).order_by("provider")
        ],
        "agents": [
            {
                "agentId": row["agent_id"],
                "agentName": row["agent__name"],
                "provider": row["provider"],
                **_totals(row),
            }
            for row in turns.values("agent_id", "agent__name", "provider")
            .annotate(**_sums())
            .order_by("agent__name", "provider")
        ],
        "sessions": [
            {
                "sessionId": row["session_id"],
                "agentId": row["agent_id"],
                "agentName": row["agent__name"],
                "provider": row["provider"],
                "firstTurnAt": row["first_turn_at"],
                "lastTurnAt": row["last_turn_at"],
                **_totals(row),
            }
            for row in turns.values("session_id", "agent_id", "agent__name", "provider")
            .annotate(**_sums(), first_turn_at=Min("occurred_at"), last_turn_at=Max("occurred_at"))
            .order_by("-last_turn_at")
        ],
        "turns": [
            _turn(turn)
            for turn in turns.select_related("agent").order_by("-occurred_at")[:RECENT_TURNS]
        ],
        "rateLimits": rate_limits(project_id),
    }


def rate_limits(project_id):
    """The last reading of each limit of each provider in this project, newest first."""
    readings = (
        Event.objects.for_project(project_id)
        .filter(type="rate_limit.reported", session__isnull=False)
        .select_related("session")
        .order_by("-project_sequence")[:RATE_LIMIT_READINGS]
    )
    latest = {}
    for event in readings:
        payload = event.payload
        key = (event.session.provider, payload.get("rateLimitType"))
        if key in latest:
            continue
        latest[key] = {
            "provider": event.session.provider,
            "rateLimitType": payload.get("rateLimitType"),
            "status": payload.get("status"),
            "utilization": payload.get("utilization"),
            "resetsAt": payload.get("resetsAt"),
            "windowMinutes": payload.get("windowMinutes"),
            "limitName": payload.get("limitName"),
            "reportedAt": event.occurred_at,
        }
    return list(latest.values())


def _sums():
    sums = {name: Sum(field) for name, field in TOKEN_FIELDS.items()}
    return {
        **sums,
        "turns": Count("id"),
        "estimated_cost": Sum("estimated_cost_usd"),
        "turns_with_cost": Count("id", filter=Q(estimated_cost_usd__isnull=False)),
    }


def _totals(row):
    return {
        "turns": row["turns"],
        "tokens": {name: row[name] for name in TOKEN_FIELDS},
        "estimatedCostUsd": row["estimated_cost"],
        "turnsWithCost": row["turns_with_cost"],
    }


def _turn(turn):
    return {
        "id": turn.id,
        "occurredAt": turn.occurred_at,
        "agentId": turn.agent_id,
        "agentName": turn.agent.name,
        "sessionId": turn.session_id,
        "provider": turn.provider,
        "outcome": turn.outcome,
        "tokens": {name: getattr(turn, field) for name, field in TOKEN_FIELDS.items()},
        "estimatedCostUsd": turn.estimated_cost_usd,
    }
