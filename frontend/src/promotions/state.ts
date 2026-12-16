import type { Promotion } from '../api/contracts';
import type { StreamEvent } from '../runtime/contract';

/** The events repeat what the answer of a command already brought, and any of them can come first. */
export function mergePromotion(promotions: Promotion[], promotion: Promotion): Promotion[] {
  const current = promotions.find((candidate) => candidate.id === promotion.id);
  if (!current) return [...promotions, promotion];
  if (Date.parse(current.updatedAt) > Date.parse(promotion.updatedAt)) return promotions;
  return promotions.map((candidate) => candidate.id === promotion.id ? promotion : candidate);
}

export function applyPromotionEvent(promotions: Promotion[], event: StreamEvent): Promotion[] {
  if (event.type === 'promotion.requested') {
    if (promotions.some((promotion) => promotion.id === event.promotionId)) return promotions;
    const { promotionId: id, projectId, agentId, repositoryId, transitionId, sourceBranch, targetBranch, requiresApproval, requestedBy, summary, status, occurredAt } = event;
    return [...promotions, { id, projectId, agentId, repositoryId, transitionId, sourceBranch, targetBranch, requiresApproval, requestedBy, summary, status, note: '', pullRequest: null, createdAt: occurredAt, updatedAt: occurredAt }];
  }
  if (event.type === 'promotion.status_changed') {
    const promotion = promotions.find((candidate) => candidate.id === event.promotionId);
    if (!promotion) return promotions;
    return mergePromotion(promotions, {
      ...promotion,
      status: event.status,
      note: event.note || promotion.note,
      pullRequest: event.pullRequest ?? promotion.pullRequest,
      updatedAt: event.occurredAt,
    });
  }
  return promotions;
}

/** The newest promotion between two branches of a codebase. */
export function latestPromotion(promotions: Promotion[], repositoryId: string, sourceBranch: string, targetBranch: string): Promotion | null {
  return promotions
    .filter((promotion) => promotion.repositoryId === repositoryId && promotion.sourceBranch === sourceBranch && promotion.targetBranch === targetBranch)
    .reduce<Promotion | null>((latest, promotion) => !latest || Date.parse(promotion.updatedAt) >= Date.parse(latest.updatedAt) ? promotion : latest, null);
}

/** The newer of two views of the same promotion. */
export function newer(first: Promotion | null, second: Promotion | null): Promotion | null {
  if (!first || !second) return first ?? second;
  if (first.id !== second.id) return Date.parse(first.createdAt) >= Date.parse(second.createdAt) ? first : second;
  return Date.parse(first.updatedAt) >= Date.parse(second.updatedAt) ? first : second;
}

export function promotionActionId(promotion: Pick<Promotion, 'id'>): string {
  return `promotion-${promotion.id}`;
}
