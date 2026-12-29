import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentWaiting } from '../api/contracts';
import { fixtureAgents, fixtureItem } from '../test/fixtures';
import type { Relationship } from '../types/coordination';
import { gathersWork, useWaiting, waitingFor, waitingSignatures } from './waiting';

const arrow = (id: string, sourceId: string, change: Partial<Relationship> = {}): Relationship => ({ id, projectId: 'project-1', kind: 'handoff', sourceId, targetId: 'joiner', instructions: '', paused: false, createdAt: '2026-12-21T10:00:00Z', ...change });

describe('agents that wait for all their work', () => {
  it('only gather the work of several arrows, and not of a cycle', () => {
    expect(gathersWork('joiner', [arrow('one', 'a')])).toBe(false);
    expect(gathersWork('joiner', [arrow('one', 'a'), arrow('two', 'b', { kind: 'message' })])).toBe(false);
    expect(gathersWork('joiner', [arrow('one', 'a'), arrow('two', 'b', { maxRounds: 2 })])).toBe(false);
    expect(gathersWork('joiner', [arrow('one', 'a'), arrow('two', 'b', { kind: 'review' })])).toBe(true);
  });

  it('name the agents that they wait for, each one once', () => {
    const waiting: AgentWaiting[] = [
      { agentId: 'joiner', chain: 'one', arrivedFrom: ['a'], waitingFor: ['b'] },
      { agentId: 'joiner', chain: 'two', arrivedFrom: [], waitingFor: ['b', 'c'] },
      { agentId: 'other', chain: 'one', arrivedFrom: [], waitingFor: ['a'] },
    ];
    const names = new Map([['b', { name: 'Tester' }]]);
    expect(waitingFor(waiting, 'joiner', names)).toEqual(['Tester', 'another agent']);
  });

  it('are only asked about in the projects where an agent waits', () => {
    const [agent] = fixtureAgents;
    const waits = { ...agent, data: { ...agent.data, waitForAll: true } };
    expect(waitingSignatures([agent], [fixtureItem], []).size).toBe(0);
    expect([...waitingSignatures([waits], [], []).keys()]).toEqual([agent.data.project]);
  });

  describe('asking the backend', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('asks once for several changes that come together', async () => {
      const [agent] = fixtureAgents;
      const nodes = [{ ...agent, data: { ...agent.data, waitForAll: true } }];
      const found: AgentWaiting[] = [{ agentId: agent.id, chain: 'one', arrivedFrom: [], waitingFor: ['b'] }];
      const api = { waiting: vi.fn().mockResolvedValue(found) };
      const { result, rerender } = renderHook(({ items }) => useWaiting(api, nodes, items, []), { initialProps: { items: [fixtureItem] } });
      rerender({ items: [{ ...fixtureItem, chainId: 'one' }] });
      rerender({ items: [{ ...fixtureItem, chainId: 'one', status: 'delivered' as const }] });

      await act(async () => { await vi.advanceTimersByTimeAsync(400); });

      expect(api.waiting).toHaveBeenCalledExactlyOnceWith(agent.data.project);
      expect(result.current).toEqual(found);
    });
  });
});
