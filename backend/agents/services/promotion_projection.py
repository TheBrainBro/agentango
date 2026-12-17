"""What the promotion events change. They belong to the project, not to a conversation."""

from django.core.exceptions import ValidationError

from agents.models import (
    CoordinationActor,
    EnvironmentTransition,
    Promotion,
    PromotionStatus,
    Repository,
)

# What a promotion can become from each status, and who can do it.
NEXT_STATUSES = {
    PromotionStatus.AWAITING_APPROVAL: {
        PromotionStatus.APPROVED: {CoordinationActor.USER},
        PromotionStatus.REJECTED: {CoordinationActor.USER},
    },
    PromotionStatus.APPROVED: {PromotionStatus.OPENED: {CoordinationActor.SYSTEM}},
    PromotionStatus.OPENED: {
        PromotionStatus.MERGED: {CoordinationActor.SYSTEM},
        PromotionStatus.CLOSED: {CoordinationActor.SYSTEM},
    },
}
FIRST_STATUSES = {PromotionStatus.AWAITING_APPROVAL, PromotionStatus.APPROVED}


def _required(payload, fields):
    missing = set(fields) - payload.keys()
    if missing:
        raise ValidationError({"payload": f"Missing fields: {', '.join(sorted(missing))}."})


def _requested(event, payload):
    _required(
        payload,
        (
            "promotionId",
            "repositoryId",
            "transitionId",
            "sourceBranch",
            "targetBranch",
            "requiresApproval",
            "requestedBy",
            "summary",
            "status",
        ),
    )
    if payload["status"] not in FIRST_STATUSES:
        raise ValidationError({"payload": "A promotion starts awaiting approval or approved."})
    if payload["requiresApproval"] and payload["status"] != PromotionStatus.AWAITING_APPROVAL:
        raise ValidationError({"payload": "This promotion needs the approval of the user."})
    promotion = Promotion(
        id=payload["promotionId"],
        project=event.project,
        agent=event.agent,
        repository=Repository.objects.for_project(event.project_id).get(id=payload["repositoryId"]),
        transition=EnvironmentTransition.objects.for_project(event.project_id).get(
            id=payload["transitionId"]
        ),
        source_branch=payload["sourceBranch"],
        target_branch=payload["targetBranch"],
        requires_approval=payload["requiresApproval"],
        requested_by=payload["requestedBy"],
        summary=payload["summary"],
        status=payload["status"],
        created_at=event.occurred_at,
        updated_at=event.occurred_at,
    )
    promotion.full_clean()
    promotion.save(force_insert=True)


def _status_changed(event, payload):
    _required(payload, ("promotionId", "previousStatus", "status", "by", "note", "pullRequest"))
    promotion = (
        Promotion.objects.select_for_update()
        .filter(id=payload["promotionId"], project=event.project, agent=event.agent)
        .first()
    )
    if promotion is None or promotion.status != payload["previousStatus"]:
        raise ValidationError("The promotion was not found in this event scope, or it changed.")
    allowed = NEXT_STATUSES.get(promotion.status, {}).get(payload["status"], set())
    if payload["by"] not in allowed:
        raise ValidationError({"payload": "This promotion cannot change like that."})
    pull = payload["pullRequest"]
    if payload["status"] == PromotionStatus.OPENED:
        if not isinstance(pull, dict) or not {"number", "url"} <= pull.keys():
            raise ValidationError({"payload": "An opened promotion needs its pull request."})
        promotion.pull_request_number = pull["number"]
        promotion.pull_request_url = pull["url"]
    promotion.status = payload["status"]
    if payload["note"]:
        promotion.note = payload["note"]
    promotion.updated_at = event.occurred_at
    promotion.full_clean()
    promotion.save()


PROMOTION_EVENTS = {
    "promotion.requested": _requested,
    "promotion.status_changed": _status_changed,
}


def apply_promotion_event(event):
    PROMOTION_EVENTS[event.type](event, event.payload)
