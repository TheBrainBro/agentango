import { describe, expect, it } from 'vitest';

import { fixtureItem } from '../test/fixtures';
import type { CoordinationItem, Relationship } from '../types/coordination';
import { cycleState, goesWhenRight } from './items';

const review: Relationship = { id: 'cycle', projectId: 'p', kind: 'review', sourceId: 'dev', targetId: 'judge', instructions: 'Check it.', maxRounds: 3, paused: false, createdAt: fixtureItem.createdAt };

function sent(minute: number, fields: Partial<CoordinationItem>): CoordinationItem {
  return { ...fixtureItem, id: `item-${minute}`, relationshipId: 'cycle', requestedBy: 'relationship', chainId: 'work-1', kind: 'review', status: 'needs_changes', createdAt: `2026-12-14T10:0${minute}:00.000Z`, ...fields };
}

describe('cycles', () => {
  it('counts the rounds of the latest work', () => {
    const first = [sent(1, {}), sent(2, { kind: 'handoff', status: 'completed' }), sent(3, { status: 'pending' })];
    expect(cycleState(review, first)).toEqual({ round: 2, maxRounds: 3, status: 'running' });
    expect(cycleState(review, [...first, sent(4, { chainId: 'work-2', status: 'completed' })])).toEqual({ round: 1, maxRounds: 3, status: 'idle' });
    expect(cycleState(review, [])).toEqual({ round: 0, maxRounds: 3, status: 'idle' });
    expect(cycleState({ ...review, maxRounds: null }, first)).toBeUndefined();
  });

  it('is stopped until the user has seen why', () => {
    const items = [sent(1, {}), sent(2, { kind: 'blocker', status: 'requested', recipientId: null })];
    expect(cycleState(review, items)?.status).toBe('stopped');
    expect(cycleState(review, [items[0], { ...items[1], status: 'completed' }])?.status).toBe('idle');
  });

  it('knows which arrows wait for the last agent of a cycle', () => {
    const arrow = (sourceId: string, targetId: string, maxRounds: number | null = null): Relationship => ({ ...review, id: `${sourceId}-${targetId}`, kind: 'handoff', sourceId, targetId, maxRounds });
    expect(goesWhenRight(arrow('judge', 'summary'), [review])).toBe(true);
    expect(goesWhenRight(arrow('dev', 'docs'), [review])).toBe(false);
    const back = arrow('tester', 'backend', 3);
    expect(goesWhenRight(arrow('tester', 'docs'), [back])).toBe(true);
    expect(goesWhenRight(back, [back])).toBe(false);
  });
});
