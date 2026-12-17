import { describe, expect, it } from 'vitest';

import type { Promotion } from '../api/contracts';
import type { StreamEvent } from '../runtime/contract';
import { applyPromotionEvent, latestPromotion, mergePromotion, newer } from './state';

const base = { schemaVersion: 1, eventId: 'event-1', projectId: 'project-1', agentId: 'agent-1', sessionId: null, sequence: null, origin: 'live', projectSequence: 1 } as const;

function requested(occurredAt = '2026-12-16T10:00:00Z'): StreamEvent {
  return { ...base, type: 'promotion.requested', occurredAt, promotionId: 'promotion-1', repositoryId: 'repository-1', transitionId: 'transition-1', sourceBranch: 'staging', targetBranch: 'main', sourceName: 'Staging', targetName: 'Production', requiresApproval: true, requestedBy: 'agent', summary: 'Ready.', status: 'awaiting_approval' };
}

function changed(status: Promotion['status'], occurredAt: string, pullRequest: Promotion['pullRequest'] = null): StreamEvent {
  return { ...base, type: 'promotion.status_changed', occurredAt, promotionId: 'promotion-1', sourceBranch: 'staging', targetBranch: 'main', previousStatus: 'awaiting_approval', status, by: 'user', note: '', pullRequest };
}

describe('promotion events', () => {
  it('adds a promotion once and follows its status and pull request', () => {
    let promotions = applyPromotionEvent([], requested());
    promotions = applyPromotionEvent(promotions, requested());
    expect(promotions).toHaveLength(1);
    expect(promotions[0]).toMatchObject({ status: 'awaiting_approval', summary: 'Ready.', pullRequest: null });

    promotions = applyPromotionEvent(promotions, changed('approved', '2026-12-16T10:01:00Z'));
    promotions = applyPromotionEvent(promotions, changed('opened', '2026-12-16T10:02:00Z', { number: 40, url: 'https://github.com/acme/shop/pull/40' }));
    expect(promotions[0]).toMatchObject({ status: 'opened', pullRequest: { number: 40 } });
    // An older event arrives late.
    promotions = applyPromotionEvent(promotions, changed('approved', '2026-12-16T10:01:30Z'));
    expect(promotions[0].status).toBe('opened');
  });

  it('ignores a change of a promotion it does not know', () => {
    expect(applyPromotionEvent([], changed('approved', '2026-12-16T10:01:00Z'))).toEqual([]);
  });

  it('picks the newest promotion between two branches', () => {
    const [first] = applyPromotionEvent([], requested());
    const second = { ...first, id: 'promotion-2', createdAt: '2026-12-16T11:00:00Z', updatedAt: '2026-12-16T11:00:00Z' };
    const promotions = mergePromotion([first], second);
    expect(latestPromotion(promotions, 'repository-1', 'staging', 'main')?.id).toBe('promotion-2');
    expect(latestPromotion(promotions, 'repository-1', 'develop', 'staging')).toBeNull();
    expect(newer(first, second)?.id).toBe('promotion-2');
    expect(newer(null, first)?.id).toBe('promotion-1');
  });
});
